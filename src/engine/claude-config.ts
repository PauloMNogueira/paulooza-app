// Configurações do Claude de cada perfil (SPEC seção 17, etapa 11): skills, comandos, agentes,
// MCPs, plugins e o CLAUDE.md da conta, com a origem de cada item (Perfil, Projeto, Plugin).
// Importa do Claude Code deste Mac (~/.claude) só configuração: nunca credenciais nem tokens, e
// nunca escreve no ~/.claude. Plugins e MCPs passam pelo próprio Claude Code (claude-cli.ts), com
// o CLAUDE_CONFIG_DIR do perfil.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join, relative, resolve } from 'node:path'
import type {
  ClaudeConfig,
  ClaudeDestino,
  ClaudeItem,
  ClaudePlugin,
  ImportResult,
  MacItem,
  NewClaudeItem,
  ProfileId,
  RepoScan,
  TimeDraft,
  TrashEntry
} from '../renderer/src/api/types.ts'
import {
  contentHash,
  copyDir,
  isSecretFile,
  itemPath,
  mcpItems,
  parseFrontmatter,
  readJson,
  sanitizeMcp,
  scanAgents,
  scanCommands,
  scanSkills,
  slug,
  Trash,
  writeItem,
  type McpConfig,
  type Where
} from './claude-files.ts'
import { macClaudeDir, type ClaudeCli, type CliPlugin } from './claude-cli.ts'
import type { TeamRepo } from './claude-team.ts'
import { collapseHome } from './paths.ts'

/** O que o serviço precisa saber do perfil. */
export interface ProfileCtx {
  id: ProfileId
  name: string
  /** CLAUDE_CONFIG_DIR do perfil (ou o ~/.claude, na conta padrão do Mac). */
  configDir: string
  /** A conta padrão do Mac: só leitura. */
  somenteLeitura?: string
  /** Pastas de projeto do perfil (caminhos completos). */
  pastasProjeto: string[]
  /** Pastas-raiz (para achar os MCPs que no Mac valem só numa pasta). */
  roots: string[]
  /** MCPs que o próprio Paulooza põe nas conversas. */
  appMcps: { name: string; detalhe: string; description: string }[]
  /** Destino Time: o repositório de skills do time configurado no perfil (sem ele, não há destino Time). */
  time?: TeamRepo
}

export interface ClaudeConfigOptions {
  dataDir: string
  cli: ClaudeCli
  /** ~/.claude do Mac (fonte da importação). */
  macDir?: string
  /** ~/.claude.json do Mac (MCPs). */
  macJson?: string
  log: (...a: unknown[]) => void
}

export const IMPORT_MARKETPLACE = 'paulooza-importados'
const PLUGIN_CACHE_MS = 20_000

export class ClaudeConfigService {
  private pluginCache = new Map<string, { at: number; list: Promise<CliPlugin[]> }>()
  private scans = new Map<string, { dir: string; fonte: string; marketplace?: string; at: number }>()

  private opts: ClaudeConfigOptions
  constructor(opts: ClaudeConfigOptions) {
    this.opts = opts
  }

  private get macDir(): string {
    return this.opts.macDir ?? macClaudeDir()
  }
  private get macJson(): string {
    return this.opts.macJson ?? process.env.PAULOOZA_MAC_CLAUDE_JSON ?? join(homedir(), '.claude.json')
  }

  /** É a pasta do Claude Code do Mac? */
  isMacDir(dir: string): boolean {
    const real = (p: string): string => {
      try {
        return realpathSync(p)
      } catch {
        return resolve(p)
      }
    }
    return real(dir) === real(this.macDir)
  }

  private profileJson(ctx: ProfileCtx): string {
    return this.isMacDir(ctx.configDir) ? this.macJson : join(ctx.configDir, '.claude.json')
  }

  trash(profileId: ProfileId): Trash {
    return new Trash(join(this.opts.dataDir, 'lixeira', profileId))
  }

  // ---------- plugins ----------

  /** Plugins do perfil (ou do Mac, com configDir vazio), guardados por alguns segundos. */
  plugins(configDir: string, fresh = false): Promise<CliPlugin[]> {
    const key = configDir || '(mac)'
    const hit = this.pluginCache.get(key)
    if (hit && !fresh && Date.now() - hit.at < PLUGIN_CACHE_MS) return hit.list
    const list = this.opts.cli.plugins(configDir && !this.isMacDir(configDir) ? configDir : '')
    this.pluginCache.set(key, { at: Date.now(), list })
    list.catch(() => this.pluginCache.delete(key))
    return list
  }

  invalidate(configDir?: string): void {
    if (configDir) this.pluginCache.delete(configDir)
    else this.pluginCache.clear()
  }

  private lastPluginDirs = new Map<string, string[]>()

  /**
   * Pastas dos plugins ativos (para os agentes dos workers), sem esperar: devolve a última leitura
   * e pede uma nova por trás.
   */
  enabledPluginDirsNow(configDir: string): string[] {
    const key = configDir || '(mac)'
    this.plugins(configDir)
      .then((list) =>
        this.lastPluginDirs.set(key, list.filter((p) => p.enabled && p.installPath && existsSync(p.installPath)).map((p) => p.installPath!))
      )
      .catch(() => {})
    return this.lastPluginDirs.get(key) ?? []
  }

  private pluginInfo(p: CliPlugin): ClaudePlugin {
    const [name, mkt = ''] = p.id.split('@')
    const manifest = p.installPath ? readJson<{ description?: string }>(join(p.installPath, '.claude-plugin', 'plugin.json')) : undefined
    const where: Where = { origem: 'plugin', label: `Plugin · ${name}`, plugin: p.id }
    const base = p.installPath && existsSync(p.installPath) ? p.installPath : undefined
    return {
      id: p.id,
      name,
      description: manifest?.description ?? '',
      version: p.version && p.version !== 'unknown' ? p.version : undefined,
      enabled: p.enabled,
      tipo: p.scope === 'synced' || mkt === 'synced' ? 'sincronizado' : mkt === IMPORT_MARKETPLACE ? 'importado' : 'marketplace',
      itens: {
        skills: base ? scanSkills(base, where).length : 0,
        comandos: base ? scanCommands(base, where).length : 0,
        agentes: base ? scanAgents(base, where).length : 0,
        mcps: Object.keys(this.pluginMcps(p)).length
      }
    }
  }

  private pluginMcps(p: CliPlugin): Record<string, McpConfig> {
    if (p.mcpServers) return p.mcpServers
    const file = p.installPath ? readJson<{ mcpServers?: Record<string, McpConfig> }>(join(p.installPath, '.mcp.json')) : undefined
    return (file?.mcpServers ?? (file as Record<string, McpConfig> | undefined) ?? {}) as Record<string, McpConfig>
  }

  // ---------- a visão da tela ----------

  async view(ctx: ProfileCtx, team?: { pendente?: TimeDraft }): Promise<ClaudeConfig> {
    const perfil: Where = { origem: 'perfil', label: 'Perfil' }
    const skills: ClaudeItem[] = []
    const agentes: ClaudeItem[] = []
    const mcps: ClaudeItem[] = []
    const C = ctx.configDir

    skills.push(...scanSkills(C, perfil), ...scanCommands(C, perfil))
    agentes.push(...scanAgents(C, perfil))
    const pj = readJson<{ mcpServers?: Record<string, McpConfig>; projects?: Record<string, { mcpServers?: Record<string, McpConfig> }> }>(this.profileJson(ctx))
    mcps.push(...mcpItems(pj?.mcpServers, perfil, 'user', this.profileJson(ctx)))

    for (const pasta of ctx.pastasProjeto) {
      const where: Where = { origem: 'projeto', label: `Projeto · ${basename(pasta)}` }
      const base = join(pasta, '.claude')
      skills.push(...scanSkills(base, where), ...scanCommands(base, where))
      agentes.push(...scanAgents(base, where))
      const mcpJson = readJson<{ mcpServers?: Record<string, McpConfig> }>(join(pasta, '.mcp.json'))
      mcps.push(...mcpItems(mcpJson?.mcpServers, where, `project|${pasta}`, join(pasta, '.mcp.json')))
      mcps.push(...mcpItems(pj?.projects?.[pasta]?.mcpServers, where, `local|${pasta}`, pasta))
    }

    let plugins: ClaudePlugin[] = []
    let aviso: string | undefined
    try {
      const list = await this.plugins(C)
      plugins = list.map((p) => this.pluginInfo(p))
      for (const p of list) {
        if (!p.installPath || !existsSync(p.installPath)) continue
        const name = p.id.split('@')[0]
        const where: Where = { origem: 'plugin', label: `Plugin · ${name}`, plugin: p.id }
        skills.push(...scanSkills(p.installPath, where), ...scanCommands(p.installPath, where))
        agentes.push(...scanAgents(p.installPath, where))
        mcps.push(...mcpItems(this.pluginMcps(p), where, `plugin|${p.id}`, p.installPath))
      }
    } catch (e) {
      aviso = `Não consegui ler os plugins pelo Claude Code: ${e instanceof Error ? e.message : e}`
    }

    for (const m of ctx.appMcps)
      mcps.push({ id: `mcp|app|${m.name}`, kind: 'mcp', name: m.name, description: m.description, origem: 'app', origemLabel: 'Paulooza', detalhe: m.detalhe })

    const claudeMd = join(C, 'CLAUDE.md')
    return {
      profileId: ctx.id,
      pasta: collapseHome(C),
      somenteLeitura: ctx.somenteLeitura,
      skills,
      agentes,
      mcps,
      plugins,
      instrucoes: { texto: existsSync(claudeMd) ? readFileSync(claudeMd, 'utf8') : '', caminho: collapseHome(claudeMd) },
      pastasProjeto: ctx.pastasProjeto.map(collapseHome),
      lixeira: this.trash(ctx.id).list().length,
      time: ctx.time ? { repositorio: ctx.time.repo, pendente: team?.pendente } : undefined,
      aviso
    }
  }

  private async findItem(ctx: ProfileCtx, id: string): Promise<ClaudeItem> {
    const v = await this.view(ctx)
    const item = [...v.skills, ...v.agentes, ...v.mcps].find((i) => i.id === id)
    if (!item) throw new Error('Item não encontrado (pode ter mudado; abra a tela de novo).')
    return item
  }

  /** Texto do item (SKILL.md, agente, comando ou a configuração do MCP sem segredos). */
  async itemText(ctx: ProfileCtx, id: string): Promise<{ texto: string; caminho: string }> {
    const item = await this.findItem(ctx, id)
    if (item.kind === 'mcp') {
      const cfg = this.mcpConfigOf(ctx, item)
      return { texto: JSON.stringify(cfg ? sanitizeMcp(cfg).cfg : { detalhe: item.detalhe }, null, 2), caminho: collapseHome(item.caminho ?? '') }
    }
    const file = item.kind === 'skill' ? join(item.caminho!, 'SKILL.md') : item.caminho!
    return { texto: readFileSync(file, 'utf8'), caminho: collapseHome(file) }
  }

  private mcpScope(item: ClaudeItem): { scope: 'user' | 'local' | 'project'; pasta?: string } {
    const [, , scope, ...rest] = item.id.split('|')
    if (scope === 'user') return { scope: 'user' }
    if (scope === 'local' || scope === 'project') return { scope, pasta: rest.slice(0, -1).join('|') }
    throw new Error('Este MCP não é do perfil nem de um projeto.')
  }

  private mcpConfigOf(ctx: ProfileCtx, item: ClaudeItem): McpConfig | undefined {
    if (item.origem === 'app' || item.origem === 'plugin') return undefined
    const { scope, pasta } = this.mcpScope(item)
    if (scope === 'project') return readJson<{ mcpServers?: Record<string, McpConfig> }>(join(pasta!, '.mcp.json'))?.mcpServers?.[item.name]
    const pj = readJson<{ mcpServers?: Record<string, McpConfig>; projects?: Record<string, { mcpServers?: Record<string, McpConfig> }> }>(this.profileJson(ctx))
    return scope === 'user' ? pj?.mcpServers?.[item.name] : pj?.projects?.[pasta!]?.mcpServers?.[item.name]
  }

  private writable(ctx: ProfileCtx): void {
    if (ctx.somenteLeitura) throw new Error(ctx.somenteLeitura)
    if (this.isMacDir(ctx.configDir)) throw new Error('O Paulooza não altera o Claude Code do Mac (~/.claude).')
  }

  saveInstructions(ctx: ProfileCtx, texto: string): void {
    this.writable(ctx)
    const file = join(ctx.configDir, 'CLAUDE.md')
    mkdirSync(ctx.configDir, { recursive: true })
    if (!texto.trim()) {
      if (existsSync(file)) this.trash(ctx.id).putFile(file, { kind: 'instrucoes', name: 'CLAUDE.md', origemLabel: 'Perfil' })
      return
    }
    writeFileSync(file, texto.endsWith('\n') ? texto : `${texto}\n`)
  }

  // ---------- excluir (vai para a lixeira) ----------

  async remove(ctx: ProfileCtx, id: string): Promise<void> {
    this.writable(ctx)
    const item = await this.findItem(ctx, id)
    if (item.origem === 'plugin') throw new Error('Itens de plugin não se excluem um a um: desative ou desinstale o plugin inteiro.')
    if (item.origem === 'app') throw new Error('Este MCP é do próprio Paulooza.')
    const t = this.trash(ctx.id)
    if (item.kind === 'mcp') {
      const cfg = this.mcpConfigOf(ctx, item)
      if (!cfg) throw new Error('Não achei a configuração deste MCP.')
      const { scope, pasta } = this.mcpScope(item)
      await this.opts.cli.removeMcp(ctx.configDir, item.name, scope, pasta)
      t.putMcp({ name: item.name, scope, pasta, cfg }, { name: item.name, origemLabel: item.origemLabel })
      return
    }
    t.putFile(item.caminho!, { kind: item.kind, name: item.name, origemLabel: item.origemLabel })
  }

  listTrash(ctx: ProfileCtx): TrashEntry[] {
    const t = this.trash(ctx.id)
    t.purge()
    return t.list().map((e) => ({ ...e, caminho: collapseHome(e.caminho) }))
  }

  async restore(ctx: ProfileCtx, trashId: string): Promise<void> {
    this.writable(ctx)
    const r = this.trash(ctx.id).restore(trashId)
    if (r.tipo === 'mcp') await this.opts.cli.addMcp(ctx.configDir, r.mcp.name, r.mcp.cfg, r.mcp.scope, r.mcp.pasta)
  }

  // ---------- plugins: ativar, desativar, desinstalar ----------

  async pluginAction(ctx: ProfileCtx, pluginId: string, acao: 'ativar' | 'desativar' | 'desinstalar'): Promise<void> {
    this.writable(ctx)
    const p = (await this.plugins(ctx.configDir, true)).find((x) => x.id === pluginId)
    if (!p) throw new Error('Plugin não encontrado.')
    if (acao === 'desinstalar' && (p.scope === 'synced' || p.id.endsWith('@synced')))
      throw new Error('Este plugin vem da conta do Claude (claude.ai); para tirar de vez, tire na organização. Aqui dá para desativar.')
    if (acao === 'ativar') await this.opts.cli.enable(ctx.configDir, pluginId)
    else if (acao === 'desativar') await this.opts.cli.disable(ctx.configDir, pluginId)
    else await this.opts.cli.uninstall(ctx.configDir, pluginId)
    this.invalidate(ctx.configDir)
  }

  // ---------- adicionar ----------

  /** Pasta base para o destino (Perfil: a pasta do perfil; Projeto: <pasta>/.claude). */
  baseFor(ctx: ProfileCtx, destino: ClaudeDestino): string {
    if (destino.tipo === 'perfil') return ctx.configDir
    if (destino.tipo === 'projeto') {
      const pasta = resolve(destino.pasta.replace(/^~(?=\/|$)/, homedir()))
      if (!ctx.pastasProjeto.includes(pasta)) throw new Error('Escolha uma das pastas dos projetos deste perfil.')
      return join(pasta, '.claude')
    }
    throw new Error('Destino inválido aqui.')
  }

  async add(ctx: ProfileCtx, item: NewClaudeItem): Promise<{ time?: TimeDraft }> {
    this.writable(ctx)
    const nome = item.nome.trim()
    if (!nome) throw new Error('Dê um nome.')
    if (item.kind === 'mcp') {
      if (item.destino.tipo === 'time') throw new Error('MCP não vai para o repositório do time.')
      const m = item.mcp
      if (!m) throw new Error('Faltou a configuração do MCP.')
      const cfg: McpConfig =
        m.tipo === 'http'
          ? { type: 'http', url: (m.url ?? '').trim() }
          : { type: 'stdio', command: (m.comando ?? '').trim(), args: (m.args ?? []).filter(Boolean) }
      if (m.tipo === 'http' && !/^https?:\/\//.test(String(cfg.url))) throw new Error('Use um endereço http(s)://.')
      if (m.tipo === 'stdio' && !cfg.command) throw new Error('Escreva o comando que inicia o MCP.')
      const name = slug(nome)
      if (item.destino.tipo === 'perfil') await this.opts.cli.addMcp(ctx.configDir, name, cfg, 'user')
      else {
        const pasta = this.baseFor(ctx, item.destino).replace(/\/\.claude$/, '')
        await this.opts.cli.addMcp(ctx.configDir, name, cfg, 'project', pasta)
      }
      return {}
    }
    const content = { kind: item.kind, nome, descricao: item.descricao ?? '', corpo: item.corpo ?? '', ferramentas: item.ferramentas, modelo: item.modelo }
    if (item.destino.tipo === 'time') {
      const team = this.requireTeam(ctx)
      if (item.kind !== 'skill') throw new Error('O repositório do time guarda skills.')
      if (!content.descricao.trim() || !content.corpo.trim()) throw new Error('Escreva a descrição e as instruções.')
      await team.open(nome)
      team.writeSkill(content)
      await team.commitPending()
      return { time: (await team.draft()) ?? undefined }
    }
    writeItem(this.baseFor(ctx, item.destino), content)
    return {}
  }

  private requireTeam(ctx: ProfileCtx): TeamRepo {
    if (!ctx.time) throw new Error('Configure o repositório do time no perfil para usar o destino Time.')
    return ctx.time
  }

  /** Para o "Criar com o Claude": a pasta onde o item deve ser escrito e o caminho final. */
  async createTarget(ctx: ProfileCtx, kind: 'skill' | 'agente' | 'comando', destino: ClaudeDestino, nome: string): Promise<{ pasta: string; caminho: string; time: boolean }> {
    this.writable(ctx)
    if (destino.tipo === 'time') {
      if (kind !== 'skill') throw new Error('O repositório do time guarda skills.')
      const dir = await this.requireTeam(ctx).open(nome || 'nova')
      return { pasta: dir, caminho: join(dir, 'skills', slug(nome) || '<nome-da-skill>'), time: true }
    }
    const base = this.baseFor(ctx, destino)
    const sub = kind === 'skill' ? 'skills' : kind === 'agente' ? 'agents' : 'commands'
    mkdirSync(join(base, sub), { recursive: true })
    return {
      pasta: join(base, sub),
      caminho: nome ? itemPath(base, kind, nome) : join(base, sub, kind === 'skill' ? '<nome>/SKILL.md' : '<nome>.md'),
      time: false
    }
  }

  // ---------- importar do Claude Code deste Mac ----------

  /** O que dá para trazer do ~/.claude, comparado com o que o perfil já tem. */
  async macItems(ctx: ProfileCtx): Promise<MacItem[]> {
    const mac = this.macDir
    const out: MacItem[] = []
    const where: Where = { origem: 'perfil', label: 'Mac' }
    const C = ctx.configDir
    const estadoOf = (src: string, dest: string): MacItem['estado'] => {
      const a = contentHash(src)
      const b = contentHash(dest)
      return !b ? 'novo' : a === b ? 'igual' : 'diferente'
    }
    for (const s of scanSkills(mac, where)) {
      const folder = basename(s.caminho!)
      const skipped = secretFilesIn(s.caminho!)
      out.push({
        id: `mac|skill|${folder}`,
        kind: 'skill',
        name: s.name,
        description: s.description,
        estado: estadoOf(s.caminho!, join(C, 'skills', folder)),
        aviso: skipped.length ? `Fica de fora (pode ter credencial): ${skipped.join(', ')}` : undefined
      })
    }
    for (const c of scanCommands(mac, where)) {
      const rel = relative(join(mac, 'commands'), c.caminho!)
      out.push({ id: `mac|comando|${rel}`, kind: 'comando', name: c.name, description: c.description, estado: estadoOf(c.caminho!, join(C, 'commands', rel)) })
    }
    for (const a of scanAgents(mac, where)) {
      const file = basename(a.caminho!)
      out.push({ id: `mac|agente|${file}`, kind: 'agente', name: a.name, description: a.description, estado: estadoOf(a.caminho!, join(C, 'agents', file)) })
    }
    if (existsSync(join(mac, 'CLAUDE.md')))
      out.push({
        id: 'mac|instrucoes|CLAUDE.md',
        kind: 'instrucoes',
        name: 'CLAUDE.md',
        description: 'Instruções gerais do Claude Code do Mac',
        estado: estadoOf(join(mac, 'CLAUDE.md'), join(C, 'CLAUDE.md'))
      })

    // MCPs: os do usuário e os que no Mac valem só numa pasta (dentro das raízes do perfil).
    const macJson = readJson<{ mcpServers?: Record<string, McpConfig>; projects?: Record<string, { mcpServers?: Record<string, McpConfig> }> }>(this.macJson)
    const pj = readJson<{ mcpServers?: Record<string, McpConfig>; projects?: Record<string, { mcpServers?: Record<string, McpConfig> }> }>(this.profileJson(ctx))
    const mcpEstado = (cfg: McpConfig, current: McpConfig | undefined): MacItem['estado'] =>
      !current ? 'novo' : JSON.stringify(sanitizeMcp(cfg).cfg) === JSON.stringify(current) ? 'igual' : 'diferente'
    const mcpAviso = (cfg: McpConfig): string | undefined => {
      const { removidos } = sanitizeMcp(cfg)
      const parts: string[] = []
      if (removidos.length) parts.push(`Segredos ficam de fora (preencha depois): ${removidos.join(', ')}`)
      if (cfg.url || cfg.type === 'http' || cfg.type === 'sse') parts.push('Se o MCP pedir login, entre de novo no perfil (o login não é copiado).')
      return parts.join(' ') || undefined
    }
    for (const [name, cfg] of Object.entries(macJson?.mcpServers ?? {}))
      out.push({ id: `mac|mcp|user|${name}`, kind: 'mcp', name, description: mcpDescription(cfg), estado: mcpEstado(cfg, pj?.mcpServers?.[name]), aviso: mcpAviso(cfg) })
    const roots = ctx.roots.map((r) => resolve(r.replace(/^~(?=\/|$)/, homedir())))
    for (const [pasta, proj] of Object.entries(macJson?.projects ?? {})) {
      if (!proj?.mcpServers || !Object.keys(proj.mcpServers).length) continue
      if (!existsSync(pasta) || !roots.some((r) => pasta === r || pasta.startsWith(`${r}/`))) continue
      for (const [name, cfg] of Object.entries(proj.mcpServers))
        out.push({
          id: `mac|mcp|local|${pasta}|${name}`,
          kind: 'mcp',
          name,
          description: `${mcpDescription(cfg)} · só em ${collapseHome(pasta)}`,
          pasta: collapseHome(pasta),
          estado: mcpEstado(cfg, pj?.projects?.[pasta]?.mcpServers?.[name]),
          aviso: mcpAviso(cfg)
        })
    }

    // Plugins: pelo próprio Claude Code (a lista do Mac é só leitura).
    try {
      const [macPlugins, mine] = await Promise.all([this.plugins(''), this.plugins(C, true).catch(() => [] as CliPlugin[])])
      for (const p of macPlugins) {
        const [name, mkt] = p.id.split('@')
        const synced = p.scope === 'synced' || mkt === 'synced'
        const has = mine.find((x) => x.id === p.id || (synced && x.id === `${name}@${IMPORT_MARKETPLACE}`))
        const manifest = p.installPath ? readJson<{ description?: string }>(join(p.installPath, '.claude-plugin', 'plugin.json')) : undefined
        const avisos: string[] = []
        if (!p.enabled) avisos.push('Desativado no Mac; vem desativado.')
        if (synced && !has) avisos.push('No Mac vem pela conta do Claude; aqui entra como cópia local (atualize importando de novo).')
        if (!synced) avisos.push(`O Claude Code do perfil instala de novo pelo marketplace ${mkt}.`)
        out.push({
          id: `mac|plugin|${p.id}`,
          kind: 'plugin',
          name,
          description: manifest?.description ?? '',
          estado: has ? (synced && has.id.endsWith('@synced') ? 'conta' : 'igual') : 'novo',
          aviso: has ? undefined : avisos.join(' ') || undefined
        })
      }
    } catch (e) {
      this.opts.log('[claude] não consegui listar os plugins do Mac', e)
    }
    return out
  }

  /** Traz os itens escolhidos (ou "tudo") do ~/.claude para o perfil. Nunca escreve no ~/.claude. */
  async importMac(ctx: ProfileCtx, ids: string[] | 'tudo'): Promise<ImportResult> {
    this.writable(ctx)
    const all = await this.macItems(ctx)
    const chosen = ids === 'tudo' ? all.filter((i) => i.estado === 'novo' || i.estado === 'diferente') : all.filter((i) => ids.includes(i.id))
    const r: ImportResult = { importados: [], avisos: [], erros: [] }
    const mac = this.macDir
    const C = ctx.configDir
    const t = this.trash(ctx.id)
    let macPlugins: CliPlugin[] | undefined
    let marketplaceChanged = false

    const replace = (dest: string, kind: TrashEntry['kind'], name: string): void => {
      if (existsSync(dest)) t.putFile(dest, { kind, name, origemLabel: 'Perfil (substituído pela importação)' })
    }

    for (const item of chosen) {
      if (item.estado === 'igual' || item.estado === 'conta') continue
      try {
        const [, kind, ...rest] = item.id.split('|')
        const key = rest.join('|')
        if (kind === 'skill') {
          const dest = join(C, 'skills', key)
          replace(dest, 'skill', item.name)
          const skipped = copyDir(join(mac, 'skills', key), dest)
          if (skipped.length) r.avisos.push(`${item.name}: ficou de fora ${skipped.join(', ')}`)
        } else if (kind === 'agente' || kind === 'comando') {
          const sub = kind === 'agente' ? 'agents' : 'commands'
          const dest = join(C, sub, key)
          replace(dest, kind, item.name)
          mkdirSync(join(dest, '..'), { recursive: true })
          writeFileSync(dest, readFileSync(join(mac, sub, key)))
        } else if (kind === 'instrucoes') {
          const dest = join(C, 'CLAUDE.md')
          replace(dest, 'instrucoes', 'CLAUDE.md')
          writeFileSync(dest, readFileSync(join(mac, 'CLAUDE.md')))
        } else if (kind === 'mcp') {
          const macJson = readJson<{ mcpServers?: Record<string, McpConfig>; projects?: Record<string, { mcpServers?: Record<string, McpConfig> }> }>(this.macJson)
          const [scope, ...more] = rest
          const name = more.pop()!
          const pasta = more.join('|')
          const cfg = scope === 'user' ? macJson?.mcpServers?.[name] : macJson?.projects?.[pasta]?.mcpServers?.[name]
          if (!cfg) throw new Error('não está mais no Mac')
          const { cfg: clean, removidos } = sanitizeMcp(cfg)
          if (item.estado === 'diferente') await this.opts.cli.removeMcp(C, name, scope === 'user' ? 'user' : 'local', pasta || undefined).catch(() => {})
          await this.opts.cli.addMcp(C, name, clean, scope === 'user' ? 'user' : 'local', pasta || undefined)
          if (removidos.length) r.avisos.push(`MCP ${name}: preencha ${removidos.join(', ')} (o segredo não foi copiado)`)
        } else if (kind === 'plugin') {
          macPlugins ??= await this.plugins('')
          const p = macPlugins.find((x) => x.id === key)
          if (!p) throw new Error('não está mais no Mac')
          const [name, mkt] = p.id.split('@')
          if (p.scope === 'synced' || mkt === 'synced') {
            this.stageSyncedPlugin(C, name, p.installPath!)
            if (!marketplaceChanged) await this.ensureImportMarketplace(C)
            marketplaceChanged = true
            await this.opts.cli.install(C, `${name}@${IMPORT_MARKETPLACE}`)
            if (!p.enabled) await this.opts.cli.disable(C, `${name}@${IMPORT_MARKETPLACE}`)
          } else {
            await this.ensureMarketplace(C, mkt)
            await this.opts.cli.install(C, p.id)
            if (!p.enabled) await this.opts.cli.disable(C, p.id)
          }
          this.invalidate(C)
        } else throw new Error('tipo desconhecido')
        r.importados.push(item.name)
      } catch (e) {
        r.erros.push(`${item.name}: ${e instanceof Error ? e.message : e}`)
      }
    }
    this.invalidate(C)
    return r
  }

  /** Copia um plugin sincronizado (pela conta) para o marketplace local do app dentro do perfil. */
  private stageSyncedPlugin(C: string, name: string, from: string): void {
    const root = join(C, IMPORT_MARKETPLACE)
    const dest = join(root, 'plugins', name)
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true })
    copyDir(from, dest)
    const manifestPath = join(root, '.claude-plugin', 'marketplace.json')
    const m = readJson<{ name: string; owner: { name: string }; plugins: { name: string; source: string; description?: string }[] }>(manifestPath) ?? {
      name: IMPORT_MARKETPLACE,
      owner: { name: 'Paulooza' },
      plugins: []
    }
    const desc = readJson<{ description?: string }>(join(dest, '.claude-plugin', 'plugin.json'))?.description
    m.plugins = [...m.plugins.filter((x) => x.name !== name), { name, source: `./plugins/${name}`, ...(desc ? { description: desc } : {}) }]
    mkdirSync(join(root, '.claude-plugin'), { recursive: true })
    writeFileSync(manifestPath, `${JSON.stringify(m, null, 2)}\n`)
  }

  private knownMarketplaces(dir: string): Record<string, { source?: Record<string, string> }> {
    return readJson(join(dir, 'plugins', 'known_marketplaces.json')) ?? {}
  }

  private async ensureImportMarketplace(C: string): Promise<void> {
    if (this.knownMarketplaces(C)[IMPORT_MARKETPLACE]) await this.opts.cli.updateMarketplace(C, IMPORT_MARKETPLACE)
    else await this.opts.cli.addMarketplace(C, join(C, IMPORT_MARKETPLACE))
  }

  /** O perfil passa a conhecer o marketplace que o Mac conhece (mesma fonte). */
  private async ensureMarketplace(C: string, name: string): Promise<void> {
    if (this.knownMarketplaces(C)[name]) return
    const src = this.knownMarketplaces(this.macDir)[name]?.source
    const source = src?.repo ?? src?.url ?? src?.path
    if (!source) throw new Error(`não sei de onde vem o marketplace ${name}`)
    await this.opts.cli.addMarketplace(C, source)
  }

  // ---------- instalar de um repositório git ou plugin ----------

  async scanRepo(ctx: ProfileCtx, fonte: string): Promise<RepoScan> {
    this.writable(ctx)
    const f = fonte.trim()
    if (!f) throw new Error('Cole o endereço do repositório ou o plugin (nome@marketplace).')
    const token = createHash('sha1').update(`${f}${Date.now()}${Math.random()}`).digest('hex').slice(0, 12)
    // nome@marketplace: um plugin de um marketplace que o perfil (ou o Mac) já conhece.
    if (/^[\w.-]+@[\w.-]+$/.test(f) && !f.includes('github.com')) {
      const [name, mkt] = f.split('@')
      this.scans.set(token, { dir: '', fonte: f, marketplace: mkt, at: Date.now() })
      return { token, fonte: f, tipo: 'marketplace', plugins: [{ name, description: `do marketplace ${mkt}` }], itens: [] }
    }
    const url = /^[\w.-]+\/[\w.-]+$/.test(f) ? `https://github.com/${f}.git` : f
    if (!/^(https?:\/\/|git@|ssh:\/\/|file:\/\/|\/)/.test(url)) throw new Error('Use um endereço git (https://…, git@…) ou dono/repositório do GitHub.')
    const dir = join(this.opts.dataDir, 'repos', token)
    mkdirSync(join(this.opts.dataDir, 'repos'), { recursive: true })
    await new Promise<void>((done, fail) =>
      execFile('git', ['clone', '--depth', '1', url, dir], { timeout: 180_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, _o, stderr) =>
        err ? fail(new Error(`Não consegui baixar: ${String(stderr || err.message).trim().split('\n').pop()}`)) : done()
      )
    )
    const market = readJson<{ name?: string; plugins?: { name: string; description?: string }[] }>(join(dir, '.claude-plugin', 'marketplace.json'))
    if (market?.plugins?.length) {
      this.scans.set(token, { dir, fonte: url, marketplace: market.name, at: Date.now() })
      return { token, fonte: url, tipo: 'marketplace', plugins: market.plugins.map((p) => ({ name: p.name, description: p.description ?? '' })), itens: [] }
    }
    const itens: RepoScan['itens'] = []
    const where: Where = { origem: 'perfil', label: 'Repositório' }
    // Pastas com SKILL.md (skills) e pastas "agents"/"commands" (agentes e comandos), até 4 níveis.
    const visit = (d: string, depth: number): void => {
      if (depth > 4) return
      const rel = relative(dir, d) || '.'
      if (existsSync(join(d, 'SKILL.md'))) {
        const { fields } = parseFrontmatter(readFileSync(join(d, 'SKILL.md'), 'utf8'))
        const name = String(fields.name || basename(d === dir ? url.replace(/\.git$/, '') : d))
        itens.push({ id: `skill|${rel}`, kind: 'skill', name, description: String(fields.description ?? '') })
        return
      }
      const parent = join(d, '..')
      if (basename(d) === 'agents')
        for (const a of scanAgents(parent, where)) itens.push({ id: `agente|${relative(dir, a.caminho!)}`, kind: 'agente', name: a.name, description: a.description })
      if (basename(d) === 'commands')
        for (const c of scanCommands(parent, where)) itens.push({ id: `comando|${relative(dir, c.caminho!)}`, kind: 'comando', name: c.name, description: c.description })
      for (const e of readdirSync(d)) {
        if ((e.startsWith('.') && e !== '.claude') || e === 'node_modules') continue
        const full = join(d, e)
        if (statSync(full).isDirectory() && basename(d) !== 'agents' && basename(d) !== 'commands') visit(full, depth + 1)
      }
    }
    visit(dir, 0)
    if (!itens.length) {
      rmSync(dir, { recursive: true, force: true })
      throw new Error('Não achei skills, agentes, comandos nem plugins nesse repositório.')
    }
    this.scans.set(token, { dir, fonte: url, at: Date.now() })
    return { token, fonte: url, tipo: 'itens', plugins: [], itens }
  }

  async installRepo(
    ctx: ProfileCtx,
    body: { token: string; plugins?: string[]; itens?: string[]; destino: ClaudeDestino }
  ): Promise<ImportResult & { time?: TimeDraft }> {
    this.writable(ctx)
    const scan = this.scans.get(body.token)
    if (!scan) throw new Error('A busca expirou; procure de novo.')
    const r: ImportResult & { time?: TimeDraft } = { importados: [], avisos: [], erros: [] }
    const C = ctx.configDir
    try {
      if (scan.marketplace) {
        if (scan.dir) {
          if (!this.knownMarketplaces(C)[scan.marketplace]) await this.opts.cli.addMarketplace(C, scan.fonte)
        } else await this.ensureMarketplace(C, scan.marketplace)
        for (const name of body.plugins ?? []) {
          try {
            await this.opts.cli.install(C, `${name}@${scan.marketplace}`)
            r.importados.push(name)
          } catch (e) {
            r.erros.push(`${name}: ${e instanceof Error ? e.message : e}`)
          }
        }
        this.invalidate(C)
        return r
      }
      const team = body.destino.tipo === 'time' ? this.requireTeam(ctx) : undefined
      for (const id of body.itens ?? []) {
        const [kind, rel] = [id.slice(0, id.indexOf('|')), id.slice(id.indexOf('|') + 1)]
        const src = rel === '.' ? scan.dir : join(scan.dir, rel)
        try {
          if (!resolve(src).startsWith(resolve(scan.dir))) throw new Error('caminho inválido')
          const name = rel === '.' ? slug(basename(scan.fonte).replace(/\.git$/, '')) : basename(src).replace(/\.md$/, '')
          if (team) {
            if (kind !== 'skill') throw new Error('o repositório do time guarda skills')
            await team.open(name)
            const fm = parseFrontmatter(readFileSync(join(src, 'SKILL.md'), 'utf8')).fields
            team.writeSkill({ kind: 'skill', nome: name, descricao: String(fm.description ?? ''), corpo: '' }, src)
          } else {
            const base = this.baseFor(ctx, body.destino)
            const dest = kind === 'skill' ? join(base, 'skills', name) : join(base, kind === 'agente' ? 'agents' : 'commands', basename(src))
            if (existsSync(dest)) throw new Error(`já existe em ${collapseHome(dest)}`)
            if (kind === 'skill') {
              const skipped = copyDir(src, dest)
              if (skipped.length) r.avisos.push(`${name}: ficou de fora ${skipped.join(', ')}`)
            } else {
              mkdirSync(join(dest, '..'), { recursive: true })
              writeFileSync(dest, readFileSync(src))
            }
          }
          r.importados.push(name)
        } catch (e) {
          r.erros.push(`${basename(src)}: ${e instanceof Error ? e.message : e}`)
        }
      }
      if (team && r.importados.length) {
        await team.commitPending()
        r.time = (await team.draft()) ?? undefined
      }
      return r
    } finally {
      if (scan.dir) rmSync(scan.dir, { recursive: true, force: true })
      this.scans.delete(body.token)
    }
  }
}

function mcpDescription(cfg: McpConfig): string {
  if (typeof cfg.url === 'string') return `${String(cfg.type ?? 'http')} · ${cfg.url.replace(/\?.*$/, '')}`
  return `stdio · ${String(cfg.command ?? '')}`
}

/** Arquivos de uma pasta que a cópia deixa de fora (credenciais). */
function secretFilesIn(dir: string): string[] {
  const out: string[] = []
  const walk = (d: string, rel: string, depth: number): void => {
    if (depth > 4) return
    let entries: string[] = []
    try {
      entries = readdirSync(d)
    } catch {
      return
    }
    for (const e of entries) {
      const full = join(d, e)
      let isDirectory = false
      try {
        isDirectory = statSync(full).isDirectory()
      } catch {
        continue
      }
      if (isDirectory) {
        if (e !== '.git' && e !== 'node_modules') walk(full, `${rel}${e}/`, depth + 1)
      } else if (isSecretFile(e)) out.push(`${rel}${e}`)
    }
  }
  walk(dir, '', 0)
  return out
}
