// Arquivos de configuração do Claude Code (SPEC seção 17): skills, comandos, agentes, CLAUDE.md
// e MCPs, lidos e escritos direto no disco. Nada aqui roda o Claude Code (ver claude-cli.ts).
//   <base>/skills/<nome>/SKILL.md   skill (pasta inteira, com arquivos de apoio)
//   <base>/commands/<nome>.md       comando (/nome)
//   <base>/agents/<nome>.md         agente
// <base> é a pasta de configuração do perfil (CLAUDE_CONFIG_DIR) ou o .claude/ de uma pasta de projeto.
import { createHash } from 'node:crypto'
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import type { ClaudeItem, ClaudeKind, ClaudeOrigem, TrashEntry } from '../renderer/src/api/types.ts'

// ---------- frontmatter ----------

export interface Frontmatter {
  fields: Record<string, string | string[]>
  body: string
}

/** Frontmatter simples (chave: valor, listas com "- item" ou "[a, b]", texto em bloco com "|" ou ">"). */
export function parseFrontmatter(text: string): Frontmatter {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!m) return { fields: {}, body: text }
  const fields: Record<string, string | string[]> = {}
  let listKey: string | undefined
  let blockKey: string | undefined
  for (const raw of m[1].split(/\r?\n/)) {
    if (blockKey && /^\s+\S/.test(raw)) {
      fields[blockKey] = `${fields[blockKey] ? `${fields[blockKey]} ` : ''}${raw.trim()}`
      continue
    }
    blockKey = undefined
    const item = /^\s+-\s+(.*)$/.exec(raw)
    if (item && listKey) {
      ;(fields[listKey] as string[]).push(unquote(item[1]))
      continue
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw)
    if (!kv) continue
    const [, key, value] = kv
    const v = value.trim()
    listKey = undefined
    if (!v) {
      fields[key] = []
      listKey = key
    } else if (v === '|' || v === '>' || v === '|-' || v === '>-') {
      fields[key] = ''
      blockKey = key
    } else
      fields[key] =
        v.startsWith('[') && v.endsWith(']')
          ? v
              .slice(1, -1)
              .split(',')
              .map((x) => unquote(x.trim()))
              .filter(Boolean)
          : unquote(v)
  }
  for (const [k, v] of Object.entries(fields)) if (Array.isArray(v) && v.length === 0) fields[k] = ''
  return { fields, body: m[2] }
}

function unquote(s: string): string {
  const t = s.trim()
  if (t.length >= 2 && ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))))
    return t.slice(1, -1).replace(/\\"/g, '"')
  return t
}

const str = (v: string | string[] | undefined): string => (Array.isArray(v) ? v.join(', ') : (v ?? '')).trim()
const list = (v: string | string[] | undefined): string[] | undefined => {
  if (v === undefined || v === '') return undefined
  const arr = (Array.isArray(v) ? v : v.split(',')).map((x) => x.trim()).filter(Boolean)
  return arr.length ? arr : undefined
}

/** Texto entre aspas duplas, seguro para YAML. */
function yamlString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim()}"`
}

// ---------- leitura ----------

export interface Where {
  origem: ClaudeOrigem
  label: string
  plugin?: string
}

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}
const isFile = (p: string): boolean => {
  try {
    return statSync(p).isFile()
  } catch {
    return false
  }
}

export function itemId(kind: ClaudeKind, origem: ClaudeOrigem, key: string): string {
  return `${kind}|${origem}|${key}`
}

/** Skills de uma pasta base (<base>/skills/<nome>/SKILL.md). Segue links simbólicos. */
export function scanSkills(base: string, where: Where): ClaudeItem[] {
  const dir = join(base, 'skills')
  if (!isDir(dir)) return []
  const out: ClaudeItem[] = []
  for (const name of readdirSync(dir).sort()) {
    if (name.startsWith('.') || name === 'synced') continue
    const file = join(dir, name, 'SKILL.md')
    if (!isFile(file)) continue
    try {
      const { fields } = parseFrontmatter(readFileSync(file, 'utf8'))
      out.push({
        id: itemId('skill', where.origem, join(dir, name)),
        kind: 'skill',
        name: str(fields.name) || name,
        description: str(fields.description),
        origem: where.origem,
        origemLabel: where.label,
        caminho: join(dir, name),
        plugin: where.plugin
      })
    } catch {
      /* ilegível: pula */
    }
  }
  return out
}

/** Comandos (<base>/commands/*.md; uma subpasta vira "pasta:comando"). */
export function scanCommands(base: string, where: Where): ClaudeItem[] {
  const dir = join(base, 'commands')
  if (!isDir(dir)) return []
  const out: ClaudeItem[] = []
  const visit = (d: string, prefix: string, depth: number): void => {
    for (const f of readdirSync(d).sort()) {
      if (f.startsWith('.')) continue
      const full = join(d, f)
      if (isDir(full) && depth === 0) visit(full, `${f}:`, 1)
      else if (f.endsWith('.md') && isFile(full)) {
        try {
          const { fields, body } = parseFrontmatter(readFileSync(full, 'utf8'))
          out.push({
            id: itemId('comando', where.origem, full),
            kind: 'comando',
            name: `${prefix}${f.slice(0, -3)}`,
            description: str(fields.description) || firstLine(body),
            origem: where.origem,
            origemLabel: where.label,
            caminho: full,
            plugin: where.plugin
          })
        } catch {
          /* pula */
        }
      }
    }
  }
  visit(dir, '', 0)
  return out
}

/** Agentes (<base>/agents/*.md). */
export function scanAgents(base: string, where: Where): ClaudeItem[] {
  const dir = join(base, 'agents')
  if (!isDir(dir)) return []
  const out: ClaudeItem[] = []
  for (const f of readdirSync(dir).sort()) {
    if (!f.endsWith('.md') || f.startsWith('.')) continue
    const full = join(dir, f)
    if (!isFile(full)) continue
    try {
      const { fields } = parseFrontmatter(readFileSync(full, 'utf8'))
      const model = str(fields.model)
      out.push({
        id: itemId('agente', where.origem, full),
        kind: 'agente',
        name: str(fields.name) || f.slice(0, -3),
        description: str(fields.description),
        origem: where.origem,
        origemLabel: where.label,
        caminho: full,
        plugin: where.plugin,
        ferramentas: list(fields.tools),
        modelo: model && model !== 'inherit' ? model : undefined
      })
    } catch {
      /* pula */
    }
  }
  return out
}

function firstLine(md: string): string {
  return (
    md
      .split(/\r?\n/)
      .map((l) => l.replace(/^#+\s*/, '').trim())
      .find(Boolean) ?? ''
  ).slice(0, 200)
}

export type McpConfig = Record<string, unknown>

/** "http · https://…" ou "stdio · npx pacote". */
export function mcpDetail(cfg: McpConfig): string {
  const type = typeof cfg.type === 'string' ? cfg.type : cfg.url ? 'http' : 'stdio'
  if (typeof cfg.url === 'string') return `${type} · ${cfg.url}`
  const args = Array.isArray(cfg.args) ? cfg.args.map(String).join(' ') : ''
  return `${type} · ${String(cfg.command ?? '')} ${args}`.trim()
}

export function readJson<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T
  } catch {
    return undefined
  }
}

/** MCPs de um objeto mcpServers. key: o que vai no id depois do tipo e da origem. */
export function mcpItems(servers: Record<string, McpConfig> | undefined, where: Where, keyPrefix: string, caminho?: string): ClaudeItem[] {
  if (!servers || typeof servers !== 'object') return []
  return Object.entries(servers).map(([name, cfg]) => ({
    id: itemId('mcp', where.origem, `${keyPrefix}|${name}`),
    kind: 'mcp' as const,
    name,
    description: '',
    origem: where.origem,
    origemLabel: where.label,
    caminho,
    plugin: where.plugin,
    detalhe: mcpDetail(cfg ?? {})
  }))
}

// ---------- segredos ----------

const SECRET_KEY = /(token|secret|senha|password|passwd|api[-_]?key|apikey|auth|bearer|cookie|credential|private[-_]?key|session)/i
const SECRET_FILE = /^(\.env(\..*)?|.*\.(pem|key|p12|pfx|keychain)|\.?credentials(\.json)?|.*secret.*|.*token.*\.json|id_rsa.*|id_ed25519.*|\.netrc|\.npmrc|\.pypirc)$/i

/** Arquivo que pode ter credencial: nunca é copiado. */
export function isSecretFile(name: string): boolean {
  return SECRET_FILE.test(name) && !/\.example$/i.test(name)
}

/**
 * Tira segredos da configuração de um MCP: valores de env e headers com nome de segredo
 * (token, api key, senha…) e argumentos do tipo --token=… ficam vazios. Devolve o que tirou.
 */
export function sanitizeMcp(cfg: McpConfig): { cfg: McpConfig; removidos: string[] } {
  const out: McpConfig = JSON.parse(JSON.stringify(cfg)) as McpConfig
  const removidos: string[] = []
  for (const field of ['env', 'headers'] as const) {
    const obj = out[field]
    if (!obj || typeof obj !== 'object') continue
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      const value = String(v ?? '')
      // ${VAR} é só referência a uma variável, não o segredo.
      if ((SECRET_KEY.test(k) || /^bearer\s/i.test(value)) && value && !/^\$\{[A-Z0-9_]+\}$/i.test(value)) {
        ;(obj as Record<string, unknown>)[k] = ''
        removidos.push(k)
      }
    }
  }
  if (Array.isArray(out.args)) {
    const args = out.args.map(String)
    for (let i = 0; i < args.length; i++) {
      const eq = /^(--?[\w-]+)=(.+)$/.exec(args[i])
      if (eq && SECRET_KEY.test(eq[1])) {
        args[i] = `${eq[1]}=`
        removidos.push(eq[1])
      } else if (/^--?[\w-]+$/.test(args[i]) && SECRET_KEY.test(args[i]) && i + 1 < args.length && !args[i + 1].startsWith('-')) {
        removidos.push(args[i])
        args[i + 1] = ''
        i++
      }
    }
    out.args = args
  }
  if (typeof out.url === 'string') {
    try {
      const u = new URL(out.url)
      for (const k of [...u.searchParams.keys()])
        if (SECRET_KEY.test(k)) {
          u.searchParams.set(k, '')
          removidos.push(k)
        }
      if (u.username || u.password) {
        u.username = ''
        u.password = ''
        removidos.push('usuário e senha da URL')
      }
      out.url = u.toString()
    } catch {
      /* URL estranha: fica como está */
    }
  }
  return { cfg: out, removidos }
}

// ---------- cópia e comparação ----------

/** Copia uma pasta seguindo links simbólicos, sem arquivos de credencial nem lixo do Finder. */
export function copyDir(src: string, dest: string): string[] {
  const skipped: string[] = []
  const real = realpathSync(src)
  mkdirSync(dirname(dest), { recursive: true })
  cpSync(real, dest, {
    recursive: true,
    dereference: true,
    filter: (from) => {
      const name = basename(from)
      if (from === real) return true
      if (name === '.DS_Store' || name === '.git' || name === 'node_modules' || name === '__pycache__') return false
      if (isSecretFile(name)) {
        skipped.push(relative(real, from))
        return false
      }
      return true
    }
  })
  return skipped
}

/** Hash do conteúdo de um arquivo ou pasta (mesmos filtros da cópia). */
export function contentHash(path: string): string | undefined {
  if (!existsSync(path)) return undefined
  const h = createHash('sha256')
  const walk = (p: string, rel: string): void => {
    const st = statSync(p)
    if (st.isDirectory()) {
      for (const f of readdirSync(p).sort()) {
        if (f === '.DS_Store' || f === '.git' || f === 'node_modules' || f === '__pycache__' || isSecretFile(f)) continue
        walk(join(p, f), `${rel}/${f}`)
      }
    } else {
      h.update(rel)
      h.update('\0')
      h.update(readFileSync(p))
      h.update('\0')
    }
  }
  walk(path, '')
  return h.digest('hex')
}

// ---------- escrita ----------

/** Nome de arquivo seguro: minúsculas, números e hífens. */
export function slug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
}

export interface ItemContent {
  kind: 'skill' | 'comando' | 'agente'
  nome: string
  descricao: string
  corpo: string
  ferramentas?: string[]
  modelo?: string
}

/** Caminho do item dentro de uma pasta base. */
export function itemPath(base: string, kind: ItemContent['kind'], nome: string): string {
  const s = slug(nome)
  if (!s) throw new Error('Dê um nome com letras ou números.')
  if (kind === 'skill') return join(base, 'skills', s)
  if (kind === 'comando') return join(base, 'commands', `${s}.md`)
  return join(base, 'agents', `${s}.md`)
}

/** Texto do arquivo do item (SKILL.md, comando ou agente). */
export function renderItem(c: ItemContent): string {
  const s = slug(c.nome)
  const head: string[] = ['---']
  if (c.kind !== 'comando') head.push(`name: ${s}`)
  head.push(`description: ${yamlString(c.descricao)}`)
  if (c.kind === 'agente') {
    if (c.ferramentas?.length) head.push(`tools: ${c.ferramentas.join(', ')}`)
    if (c.modelo) head.push(`model: ${c.modelo}`)
  }
  head.push('---', '')
  return `${head.join('\n')}${c.corpo.trim()}\n`
}

/** Escreve o item novo; não sobrescreve um que já exista. Devolve o caminho. */
export function writeItem(base: string, c: ItemContent): string {
  if (!c.descricao.trim()) throw new Error('Escreva quando o Claude deve usar (a descrição).')
  if (!c.corpo.trim()) throw new Error('Escreva as instruções.')
  const path = itemPath(base, c.kind, c.nome)
  if (existsSync(path)) throw new Error(`Já existe ${c.kind === 'agente' ? 'um agente' : c.kind === 'skill' ? 'uma skill' : 'um comando'} com esse nome em ${path}.`)
  const file = c.kind === 'skill' ? join(path, 'SKILL.md') : path
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, renderItem(c))
  return path
}

// ---------- lixeira (restaura por 30 dias) ----------

export const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000

interface TrashMeta extends Omit<TrashEntry, 'expiraEm'> {
  /** Arquivo/pasta guardada (conteudo) ou MCP (configuração e escopo). */
  tipo: 'arquivo' | 'mcp'
  mcp?: { name: string; scope: 'user' | 'local' | 'project'; pasta?: string; cfg: McpConfig }
}

export class Trash {
  private dir: string
  constructor(dir: string) {
    this.dir = dir
  }

  private metaOf(id: string): TrashMeta | undefined {
    return readJson<TrashMeta>(join(this.dir, id, 'meta.json'))
  }

  list(now = Date.now()): TrashEntry[] {
    if (!isDir(this.dir)) return []
    const out: TrashEntry[] = []
    for (const id of readdirSync(this.dir)) {
      const meta = this.metaOf(id)
      if (!meta) continue
      out.push({ id, kind: meta.kind, name: meta.name, origemLabel: meta.origemLabel, caminho: meta.caminho, excluidoEm: meta.excluidoEm, expiraEm: meta.excluidoEm + TRASH_DAYS * DAY })
    }
    return out.filter((e) => e.expiraEm > now).sort((a, b) => b.excluidoEm - a.excluidoEm)
  }

  /** Move um arquivo ou pasta para a lixeira. */
  putFile(path: string, info: Pick<TrashEntry, 'kind' | 'name' | 'origemLabel'>, now = Date.now()): string {
    const id = `${now.toString(36)}-${createHash('sha1').update(path + Math.random()).digest('hex').slice(0, 6)}`
    const box = join(this.dir, id)
    mkdirSync(box, { recursive: true })
    const meta: TrashMeta = { id, ...info, caminho: path, excluidoEm: now, tipo: 'arquivo' }
    // Link simbólico: guarda o link, não o destino.
    const st = lstatSync(path)
    try {
      renameSync(path, join(box, 'conteudo'))
    } catch {
      // Outro disco: copia e apaga.
      cpSync(path, join(box, 'conteudo'), { recursive: true, verbatimSymlinks: st.isSymbolicLink() })
      rmSync(path, { recursive: true, force: true })
    }
    writeFileSync(join(box, 'meta.json'), JSON.stringify(meta, null, 2))
    return id
  }

  /** Guarda a configuração de um MCP (quem remove é o Claude Code). */
  putMcp(mcp: NonNullable<TrashMeta['mcp']>, info: Pick<TrashEntry, 'name' | 'origemLabel'>, now = Date.now()): string {
    const id = `${now.toString(36)}-${createHash('sha1').update(mcp.name + Math.random()).digest('hex').slice(0, 6)}`
    mkdirSync(join(this.dir, id), { recursive: true })
    const meta: TrashMeta = { id, kind: 'mcp', ...info, caminho: mcp.pasta ?? '', excluidoEm: now, tipo: 'mcp', mcp }
    writeFileSync(join(this.dir, id, 'meta.json'), JSON.stringify(meta, null, 2))
    return id
  }

  /** Tira da lixeira. Arquivo: volta para o lugar (se o lugar estiver livre). MCP: devolve a configuração para o Claude Code readicionar. */
  restore(id: string): { tipo: 'arquivo'; caminho: string } | { tipo: 'mcp'; mcp: NonNullable<TrashMeta['mcp']> } {
    const meta = this.metaOf(id)
    if (!meta) throw new Error('Item não encontrado na lixeira.')
    if (meta.tipo === 'mcp' && meta.mcp) {
      rmSync(join(this.dir, id), { recursive: true, force: true })
      return { tipo: 'mcp', mcp: meta.mcp }
    }
    if (existsSync(meta.caminho)) throw new Error(`Já existe outro item em ${meta.caminho}. Exclua ou renomeie antes de restaurar.`)
    mkdirSync(dirname(meta.caminho), { recursive: true })
    renameSync(join(this.dir, id, 'conteudo'), meta.caminho)
    rmSync(join(this.dir, id), { recursive: true, force: true })
    return { tipo: 'arquivo', caminho: meta.caminho }
  }

  /** Apaga de vez o que passou de 30 dias. */
  purge(now = Date.now()): number {
    if (!isDir(this.dir)) return 0
    let n = 0
    for (const id of readdirSync(this.dir)) {
      const meta = this.metaOf(id)
      if (meta && meta.excluidoEm + TRASH_DAYS * DAY > now) continue
      rmSync(join(this.dir, id), { recursive: true, force: true })
      n++
    }
    return n
  }
}
