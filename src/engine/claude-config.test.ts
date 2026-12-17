// Testes das configurações do Claude (etapa 11). Rodar: npm test
// Tudo em pastas temporárias: um "Mac" de mentira (~/.claude), a pasta do perfil e um Claude
// Code de mentira que registra o que o app pediu (plugins e MCPs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ClaudeConfigService, IMPORT_MARKETPLACE, type ProfileCtx } from './claude-config.ts'
import { ClaudeCli, type ClaudeRunner, type CliPlugin } from './claude-cli.ts'
import { TeamRepo, addToCatalog, parseTeamRepo, proposeMessage } from './claude-team.ts'
import { parseFrontmatter, sanitizeMcp, slug, Trash, TRASH_DAYS } from './claude-files.ts'
import { listAgents } from './agents.ts'

const write = (file: string, text: string): void => {
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, text)
}

/** Fotografia de uma pasta (caminho, tamanho e data) para provar que nada mudou. */
function snapshot(dir: string): string {
  const out: string[] = []
  const walk = (d: string): void => {
    for (const f of readdirSync(d).sort()) {
      const full = join(d, f)
      const st = statSync(full)
      if (st.isDirectory()) walk(full)
      else out.push(`${full}:${st.size}:${st.mtimeMs}`)
    }
  }
  walk(dir)
  return out.join('\n')
}

interface Fake {
  calls: { args: string[]; configDir: string; cwd?: string }[]
  plugins: Map<string, CliPlugin[]>
}

/** Claude Code de mentira: plugin list/install/disable e mcp add-json/remove, como o de verdade grava. */
function fakeRunner(fake: Fake): ClaudeRunner {
  return async (args, { configDir, cwd }) => {
    fake.calls.push({ args, configDir, cwd })
    const key = configDir || '(mac)'
    const list = fake.plugins.get(key) ?? []
    const json = join(configDir, '.claude.json')
    const read = (): { mcpServers?: Record<string, unknown>; projects?: Record<string, { mcpServers?: Record<string, unknown> }> } =>
      existsSync(json) ? JSON.parse(readFileSync(json, 'utf8')) : {}
    if (args[0] === 'plugin' && args[1] === 'list') return { code: 0, stdout: JSON.stringify(list), stderr: '' }
    if (args[0] === 'plugin' && args[1] === 'install') {
      fake.plugins.set(key, [...list, { id: args[2], scope: 'user', enabled: true }])
      return { code: 0, stdout: 'ok', stderr: '' }
    }
    if (args[0] === 'plugin' && (args[1] === 'disable' || args[1] === 'enable')) {
      fake.plugins.set(key, list.map((p) => (p.id === args[2] ? { ...p, enabled: args[1] === 'enable' } : p)))
      return { code: 0, stdout: 'ok', stderr: '' }
    }
    if (args[0] === 'plugin' && args[1] === 'uninstall') {
      fake.plugins.set(key, list.filter((p) => p.id !== args[2]))
      return { code: 0, stdout: 'ok', stderr: '' }
    }
    if (args[0] === 'plugin' && args[1] === 'marketplace') {
      const known = join(configDir, 'plugins', 'known_marketplaces.json')
      const k = existsSync(known) ? JSON.parse(readFileSync(known, 'utf8')) : {}
      if (args[2] === 'add') k[args[3].includes(IMPORT_MARKETPLACE) ? IMPORT_MARKETPLACE : 'claude-plugins-official'] = { source: { source: 'github', repo: args[3] } }
      write(known, JSON.stringify(k))
      return { code: 0, stdout: 'ok', stderr: '' }
    }
    if (args[0] === 'mcp' && args[1] === 'add-json') {
      const [, , , scope, name, cfg] = args
      const j = read()
      if (scope === 'user') j.mcpServers = { ...j.mcpServers, [name]: JSON.parse(cfg) }
      else if (scope === 'local') {
        j.projects ??= {}
        j.projects[cwd!] = { mcpServers: { ...j.projects[cwd!]?.mcpServers, [name]: JSON.parse(cfg) } }
      } else write(join(cwd!, '.mcp.json'), JSON.stringify({ mcpServers: { [name]: JSON.parse(cfg) } }))
      write(json, JSON.stringify(j))
      return { code: 0, stdout: 'ok', stderr: '' }
    }
    if (args[0] === 'mcp' && args[1] === 'remove') {
      const [, , , scope, name] = args
      const j = read()
      if (scope === 'user' && j.mcpServers) delete j.mcpServers[name]
      if (scope === 'local' && j.projects?.[cwd!]?.mcpServers) delete j.projects[cwd!].mcpServers![name]
      write(json, JSON.stringify(j))
      return { code: 0, stdout: 'ok', stderr: '' }
    }
    return { code: 1, stdout: '', stderr: `comando inesperado: ${args.join(' ')}` }
  }
}

function setup(): { root: string; mac: string; macJson: string; perfil: string; proj: string; fake: Fake; svc: ClaudeConfigService; ctx: ProfileCtx } {
  const root = mkdtempSync(join(tmpdir(), 'paulooza-claude-'))
  const mac = join(root, 'home', '.claude')
  const macJson = join(root, 'home', '.claude.json')
  const perfil = join(root, 'dados', 'perfis', 'trabalho', 'claude')
  const proj = join(root, 'home', 'trabalho', 'loja')
  mkdirSync(perfil, { recursive: true })
  mkdirSync(proj, { recursive: true })
  // O "Mac": agentes Bill e Steve, skill jira-card (com um .env que não pode vir), skill por link
  // simbólico, comando, CLAUDE.md, um MCP com token e um que vale só numa pasta, plugins.
  write(join(mac, 'agents', 'steve.md'), '---\nname: steve\ndescription: "Steve, tech lead"\ntools: Read, Grep\n---\nVocê é o Steve.')
  write(join(mac, 'agents', 'bill.md'), '---\nname: bill\ndescription: Bill, engenheiro\n---\nVocê é o Bill.')
  write(join(mac, 'skills', 'jira-card', 'SKILL.md'), '---\nname: jira-card\ndescription: "Cards do Jira"\n---\nComo escrever cards.')
  write(join(mac, 'skills', 'jira-card', 'references', 'campos.md'), 'customfield_10099')
  write(join(mac, 'skills', 'jira-card', '.env'), 'JIRA_API_TOKEN=segredo-de-verdade')
  write(join(root, 'home', '.agents', 'skills', 'grilling', 'SKILL.md'), '---\nname: grilling\ndescription: Grill\n---\nPerguntas.')
  symlinkSync(join(root, 'home', '.agents', 'skills', 'grilling'), join(mac, 'skills', 'grilling'))
  write(join(mac, 'skills', 'synced', 'x', 'SKILL.md'), '---\nname: x\n---\n')
  write(join(mac, 'commands', 'revisar.md'), '---\ndescription: Revisar a PR\n---\nRevise.')
  write(join(mac, 'CLAUDE.md'), 'Responda em português.')
  write(
    macJson,
    JSON.stringify({
      oauthAccount: { emailAddress: 'nao-pode-vir@exemplo.com' },
      mcpServers: {
        alexa: { type: 'stdio', command: 'npx', args: ['voice-monkey', '--token=abc123'], env: { VOICE_MONKEY_TOKEN: 'segredo', REGIAO: 'br' } }
      },
      projects: { [join(root, 'home', 'trabalho')]: { mcpServers: { atlassian: { type: 'http', url: 'https://mcp.atlassian.com/v1/mcp' } } } }
    })
  )
  mkdirSync(join(root, 'home', 'trabalho'), { recursive: true })
  write(join(mac, '.credentials.json'), '{"claudeAiOauth":{"accessToken":"sk-ant-nao-pode-vir"}}')
  const syncedPath = join(mac, 'plugins', 'synced', 'org', 'time-jira')
  write(join(syncedPath, '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'time-jira', description: 'Skills de Jira do time' }))
  write(join(syncedPath, 'skills', 'jira', 'SKILL.md'), '---\nname: jira\ndescription: Jira\n---\nJira.')
  write(join(mac, 'plugins', 'known_marketplaces.json'), JSON.stringify({ 'claude-plugins-official': { source: { source: 'github', repo: 'anthropics/claude-plugins-official' } } }))
  const fake: Fake = {
    calls: [],
    plugins: new Map([
      [
        '(mac)',
        [
          { id: 'time-jira@synced', scope: 'synced', enabled: true, installPath: syncedPath },
          { id: 'figma@claude-plugins-official', scope: 'user', enabled: false, installPath: join(mac, 'plugins', 'cache', 'figma') }
        ]
      ]
    ])
  }
  const svc = new ClaudeConfigService({ dataDir: join(root, 'dados'), cli: new ClaudeCli(fakeRunner(fake)), macDir: mac, macJson, log: () => {} })
  const ctx: ProfileCtx = {
    id: 'trabalho',
    name: 'Trabalho',
    configDir: perfil,
    pastasProjeto: [proj],
    roots: [join(root, 'home', 'trabalho')],
    appMcps: [{ name: 'paulooza', description: 'app', detalhe: 'interno' }],
    time: undefined
  }
  return { root, mac, macJson, perfil, proj, fake, svc, ctx }
}

test('frontmatter: aspas, listas, texto em bloco e corpo', () => {
  const fm = parseFrontmatter('---\nname: a\ndescription: >\n  linha um\n  linha dois\ntools:\n  - Read\n  - Bash\nmodel: "sonnet"\n---\ncorpo\n')
  assert.equal(fm.fields.description, 'linha um linha dois')
  assert.deepEqual(fm.fields.tools, ['Read', 'Bash'])
  assert.equal(fm.fields.model, 'sonnet')
  assert.equal(fm.body, 'corpo\n')
  assert.equal(slug('Revisar PR do Time!'), 'revisar-pr-do-time')
})

test('segredos de MCP ficam de fora (env, headers, argumentos e URL); ${VAR} fica', () => {
  const { cfg, removidos } = sanitizeMcp({
    command: 'npx',
    args: ['srv', '--api-key=xyz', '--token', 'abc', '--porta', '3000'],
    env: { GITHUB_TOKEN: 'ghp_x', REGIAO: 'br', API_KEY: '${API_KEY}' },
    headers: { Authorization: 'Bearer zzz' },
    url: 'https://u:p@exemplo.com/mcp?apikey=1&x=2'
  })
  assert.deepEqual(cfg.args, ['srv', '--api-key=', '--token', '', '--porta', '3000'])
  assert.deepEqual(cfg.env, { GITHUB_TOKEN: '', REGIAO: 'br', API_KEY: '${API_KEY}' })
  assert.deepEqual(cfg.headers, { Authorization: '' })
  assert.ok(!String(cfg.url).includes('u:p@') && String(cfg.url).includes('apikey=&'))
  assert.ok(removidos.includes('GITHUB_TOKEN') && removidos.includes('Authorization'))
})

test('importar do Mac: lista o que dá para trazer, com estado e avisos', async () => {
  const { svc, ctx } = setup()
  const items = await svc.macItems(ctx)
  const byId = new Map(items.map((i) => [i.id, i]))
  assert.ok(byId.has('mac|agente|steve.md') && byId.has('mac|agente|bill.md'))
  assert.ok(byId.has('mac|skill|jira-card') && byId.has('mac|skill|grilling'), 'skill por link simbólico também')
  assert.ok(!items.some((i) => i.name === 'x'), 'skills sincronizadas pela conta ficam de fora')
  assert.match(byId.get('mac|skill|jira-card')!.aviso!, /\.env/)
  assert.ok(byId.has('mac|comando|revisar.md') && byId.has('mac|instrucoes|CLAUDE.md'))
  assert.match(byId.get('mac|mcp|user|alexa')!.aviso!, /VOICE_MONKEY_TOKEN/)
  assert.ok([...byId.keys()].some((k) => k.startsWith('mac|mcp|local|') && k.endsWith('|atlassian')), 'MCP que vale só numa pasta das raízes')
  assert.ok(byId.has('mac|plugin|time-jira@synced') && byId.has('mac|plugin|figma@claude-plugins-official'))
  assert.ok(items.every((i) => i.estado === 'novo'))
})

test('importar tudo: copia só configuração, sem credenciais, e não toca no ~/.claude', async () => {
  const { svc, ctx, mac, macJson, perfil, fake } = setup()
  const before = snapshot(join(mac, '..'))
  const r = await svc.importMac(ctx, 'tudo')
  assert.deepEqual(r.erros, [])
  assert.equal(snapshot(join(mac, '..')), before, 'nada mudou no Mac')
  // Arquivos
  assert.match(readFileSync(join(perfil, 'agents', 'steve.md'), 'utf8'), /Você é o Steve/)
  assert.ok(existsSync(join(perfil, 'skills', 'jira-card', 'references', 'campos.md')))
  assert.ok(!existsSync(join(perfil, 'skills', 'jira-card', '.env')), 'o .env não vem')
  assert.ok(!statSync(join(perfil, 'skills', 'grilling')).isSymbolicLink(), 'link vira cópia de verdade')
  assert.ok(existsSync(join(perfil, 'commands', 'revisar.md')) && existsSync(join(perfil, 'CLAUDE.md')))
  assert.ok(!existsSync(join(perfil, '.credentials.json')))
  const dump = JSON.stringify(readdirSync(perfil, { recursive: true }))
  assert.ok(!dump.includes('credentials'))
  // MCPs pelo Claude Code do perfil, sem o segredo
  const pj = JSON.parse(readFileSync(join(perfil, '.claude.json'), 'utf8'))
  assert.equal(pj.mcpServers.alexa.env.VOICE_MONKEY_TOKEN, '')
  assert.equal(pj.mcpServers.alexa.env.REGIAO, 'br')
  assert.deepEqual(pj.mcpServers.alexa.args, ['voice-monkey', '--token='])
  assert.ok(!JSON.stringify(pj).includes('nao-pode-vir'), 'a conta do Mac não vem junto')
  assert.ok(r.avisos.some((a) => a.includes('VOICE_MONKEY_TOKEN')))
  // Plugins: tudo com o CLAUDE_CONFIG_DIR do perfil, nunca no do Mac
  const mutating = fake.calls.filter((c) => !(c.args[0] === 'plugin' && c.args[1] === 'list'))
  assert.ok(mutating.length > 0 && mutating.every((c) => c.configDir === perfil))
  assert.ok(fake.calls.some((c) => c.args.join(' ') === `plugin install time-jira@${IMPORT_MARKETPLACE} --scope user`))
  assert.ok(existsSync(join(perfil, IMPORT_MARKETPLACE, 'plugins', 'time-jira', 'skills', 'jira', 'SKILL.md')))
  assert.ok(fake.calls.some((c) => c.args.join(' ') === 'plugin marketplace add anthropics/claude-plugins-official'))
  assert.ok(fake.calls.some((c) => c.args.join(' ') === 'plugin disable figma@claude-plugins-official'), 'desativado no Mac fica desativado')
  // Depois: tudo "igual"
  const again = await svc.macItems(ctx)
  assert.ok(again.filter((i) => i.kind !== 'plugin').every((i) => i.estado === 'igual'), JSON.stringify(again.filter((i) => i.estado !== 'igual')))
  assert.ok(readFileSync(macJson, 'utf8').includes('abc123'), 'o Mac continua com o token dele')
})

test('importar item a item; substituir manda o antigo para a lixeira', async () => {
  const { svc, ctx, perfil } = setup()
  write(join(perfil, 'agents', 'steve.md'), '---\nname: steve\n---\nVersão antiga.')
  const items = await svc.macItems(ctx)
  assert.equal(items.find((i) => i.id === 'mac|agente|steve.md')!.estado, 'diferente')
  const r = await svc.importMac(ctx, ['mac|agente|steve.md'])
  assert.deepEqual(r.importados, ['steve'])
  assert.ok(!existsSync(join(perfil, 'agents', 'bill.md')), 'só o que foi escolhido')
  assert.match(readFileSync(join(perfil, 'agents', 'steve.md'), 'utf8'), /Você é o Steve/)
  const lixo = svc.listTrash(ctx)
  assert.equal(lixo.length, 1)
  assert.match(lixo[0].origemLabel, /substituído/)
})

test('a visão mostra a origem de cada item: Perfil, Projeto, Plugin e Paulooza', async () => {
  const { svc, ctx, perfil, proj, fake, root } = setup()
  write(join(perfil, 'skills', 'minha', 'SKILL.md'), '---\nname: minha\ndescription: do perfil\n---\nx')
  write(join(proj, '.claude', 'agents', 'revisor.md'), '---\nname: revisor\ndescription: do projeto\n---\nx')
  write(join(proj, '.mcp.json'), JSON.stringify({ mcpServers: { banco: { command: 'psql-mcp' } } }))
  const plug = join(root, 'plug')
  write(join(plug, 'skills', 'jira', 'SKILL.md'), '---\nname: jira\ndescription: do plugin\n---\nx')
  write(join(plug, 'agents', 'dani.md'), '---\nname: dani\ndescription: do plugin\n---\nx')
  fake.plugins.set(perfil, [{ id: 'time-jira@synced', scope: 'synced', enabled: true, installPath: plug }])
  const v = await svc.view(ctx)
  const label = (list: { name: string; origemLabel: string }[], name: string): string | undefined => list.find((i) => i.name === name)?.origemLabel
  assert.equal(label(v.skills, 'minha'), 'Perfil')
  assert.equal(label(v.skills, 'jira'), 'Plugin · time-jira')
  assert.equal(label(v.agentes, 'revisor'), 'Projeto · loja')
  assert.equal(label(v.agentes, 'dani'), 'Plugin · time-jira')
  assert.equal(label(v.mcps, 'banco'), 'Projeto · loja')
  assert.equal(label(v.mcps, 'paulooza'), 'Paulooza')
  assert.deepEqual(v.plugins.map((p) => [p.id, p.tipo, p.itens.skills, p.itens.agentes]), [['time-jira@synced', 'sincronizado', 1, 1]])
  await assert.rejects(svc.remove(ctx, v.skills.find((s) => s.name === 'jira')!.id), /desative ou desinstale o plugin/)
  await assert.rejects(svc.pluginAction(ctx, 'time-jira@synced', 'desinstalar'), /conta do Claude/)
  await svc.pluginAction(ctx, 'time-jira@synced', 'desativar')
  assert.equal(fake.plugins.get(perfil)![0].enabled, false)
})

test('adicionar pelo formulário (Perfil e Projeto) e excluir para a lixeira, restaurando depois', async () => {
  const { svc, ctx, perfil, proj } = setup()
  await svc.add(ctx, { kind: 'skill', nome: 'Resumo do Dia', descricao: 'Resume o dia: quando o Paulo pedir "resumo"', corpo: 'Liste o que foi feito.', destino: { tipo: 'perfil' } })
  const file = join(perfil, 'skills', 'resumo-do-dia', 'SKILL.md')
  const fm = parseFrontmatter(readFileSync(file, 'utf8'))
  assert.equal(fm.fields.name, 'resumo-do-dia')
  assert.equal(fm.fields.description, 'Resume o dia: quando o Paulo pedir "resumo"')
  await assert.rejects(svc.add(ctx, { kind: 'skill', nome: 'resumo do dia', descricao: 'x', corpo: 'y', destino: { tipo: 'perfil' } }), /Já existe/)
  await svc.add(ctx, { kind: 'agente', nome: 'qa', descricao: 'Testa', corpo: 'Você testa.', ferramentas: ['Read', 'Bash'], modelo: 'sonnet', destino: { tipo: 'projeto', pasta: proj } })
  assert.match(readFileSync(join(proj, '.claude', 'agents', 'qa.md'), 'utf8'), /tools: Read, Bash\nmodel: sonnet/)
  await assert.rejects(svc.add(ctx, { kind: 'agente', nome: 'y', descricao: 'x', corpo: 'y', destino: { tipo: 'projeto', pasta: '/tmp' } }), /pastas dos projetos/)
  await svc.add(ctx, { kind: 'mcp', nome: 'clima', descricao: '', mcp: { tipo: 'http', url: 'https://clima.exemplo/mcp' }, destino: { tipo: 'perfil' } })

  let v = await svc.view(ctx)
  const skill = v.skills.find((s) => s.name === 'resumo-do-dia')!
  await svc.remove(ctx, skill.id)
  assert.ok(!existsSync(join(perfil, 'skills', 'resumo-do-dia')))
  await svc.remove(ctx, v.mcps.find((m) => m.name === 'clima')!.id)
  v = await svc.view(ctx)
  assert.ok(!v.mcps.some((m) => m.name === 'clima'))
  const lixo = svc.listTrash(ctx)
  assert.deepEqual(lixo.map((e) => e.name).sort(), ['clima', 'resumo-do-dia'])
  for (const e of lixo) await svc.restore(ctx, e.id)
  v = await svc.view(ctx)
  assert.ok(v.skills.some((s) => s.name === 'resumo-do-dia') && v.mcps.some((m) => m.name === 'clima'))
  assert.equal(svc.listTrash(ctx).length, 0)
})

test('lixeira: some de vez depois de 30 dias', () => {
  const root = mkdtempSync(join(tmpdir(), 'paulooza-lixeira-'))
  write(join(root, 'a.md'), 'a')
  write(join(root, 'b.md'), 'b')
  const t = new Trash(join(root, 'lixeira'))
  const now = Date.now()
  t.putFile(join(root, 'a.md'), { kind: 'agente', name: 'a', origemLabel: 'Perfil' }, now - (TRASH_DAYS + 1) * 864e5)
  t.putFile(join(root, 'b.md'), { kind: 'agente', name: 'b', origemLabel: 'Perfil' }, now - 2 * 864e5)
  assert.deepEqual(t.list(now).map((e) => e.name), ['b'])
  assert.equal(t.purge(now), 1)
  assert.equal(readdirSync(join(root, 'lixeira')).length, 1)
})

test('conta padrão do Mac: a tela é só leitura e o Claude Code do Mac nunca é alterado', async () => {
  const { svc, ctx, mac } = setup()
  const macCtx = { ...ctx, configDir: mac, somenteLeitura: 'só leitura' }
  const v = await svc.view(macCtx)
  assert.ok(v.agentes.some((a) => a.name === 'steve'))
  await assert.rejects(svc.add(macCtx, { kind: 'agente', nome: 'z', descricao: 'z', corpo: 'z', destino: { tipo: 'perfil' } }), /só leitura/)
  await assert.rejects(svc.importMac({ ...ctx, configDir: mac }, 'tudo'), /não altera o Claude Code do Mac/)
  const cli = new ClaudeCli(async () => ({ code: 0, stdout: '', stderr: '' }))
  process.env.PAULOOZA_MAC_CLAUDE_DIR = mac
  try {
    await assert.rejects(cli.install(mac, 'x@y'), /não altera o Claude Code do Mac/)
  } finally {
    delete process.env.PAULOOZA_MAC_CLAUDE_DIR
  }
})

test('workers: o perfil com conta própria vê os agentes dele e dos plugins, não os do Mac', () => {
  const { perfil, mac, root } = setup()
  write(join(perfil, 'agents', 'steve.md'), '---\nname: steve\ndescription: importado\n---\nx')
  write(join(root, 'plug', 'agents', 'dani.md'), '---\nname: dani\ndescription: plugin\n---\nx')
  const list = listAgents({ perfil, plugins: [join(root, 'plug')], mac: null })
  assert.deepEqual(list.map((a) => `${a.name}:${a.origem}`).sort(), ['dani:plugin', 'steve:perfil'])
  assert.ok(listAgents({ mac: join(mac, 'agents') }).some((a) => a.name === 'bill'), 'conta do Mac continua vendo o ~/.claude')
})

function gitIn(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
}

test('destino Time: prepara o commit numa cópia local e só faz push quando confirmado', async () => {
  const root = mkdtempSync(join(tmpdir(), 'paulooza-time-'))
  // "GitHub" de mentira: um repositório bare local com o formato do agent-skills.
  const bare = join(root, 'remoto.git')
  gitIn(root, 'init', '--bare', '-b', 'main', bare)
  const seed = join(root, 'seed')
  gitIn(root, 'clone', bare, seed)
  write(join(seed, 'catalog.json'), JSON.stringify({ commands: [], skills: [{ name: 'aws', title: 'AWS', description: 'x', credentials: [] }] }, null, 2))
  write(join(seed, 'skills', 'README.md'), '# skills/\n\nSkills atuais: `aws`, `jira` (veja o catálogo).\n')
  write(join(seed, 'skills', 'aws', 'SKILL.md'), '---\nname: aws\n---\n')
  gitIn(seed, 'add', '-A')
  gitIn(seed, 'commit', '-m', 'inicial')
  gitIn(seed, 'push', 'origin', 'main')
  const remoteHead = (): string => gitIn(bare, 'rev-parse', 'main').trim()
  const branches = (): string => gitIn(bare, 'branch', '--list')
  const head0 = remoteHead()

  const team = new TeamRepo(join(root, 'dados'), 'exemplo/agent-skills', bare)
  const fake: Fake = { calls: [], plugins: new Map() }
  const svc = new ClaudeConfigService({ dataDir: join(root, 'dados'), cli: new ClaudeCli(fakeRunner(fake)), macDir: join(root, 'mac'), log: () => {} })
  const perfil = join(root, 'perfil')
  mkdirSync(perfil)
  const ctx: ProfileCtx = { id: 'trabalho', name: 'Trabalho', configDir: perfil, pastasProjeto: [], roots: [], appMcps: [], time: team }

  const r = await svc.add(ctx, { kind: 'skill', nome: 'Cobrar CI', descricao: 'Quando a PR estiver com CI vermelho', corpo: 'Veja o CI.', destino: { tipo: 'time' } })
  assert.ok(r.time, 'envio preparado')
  assert.match(r.time.branch, /^paulooza\/skill-cobrar-ci-/)
  assert.equal(r.time.mensagem, 'feat(skills): adiciona cobrar-ci')
  assert.deepEqual(r.time.arquivos.sort(), ['catalog.json', 'skills/README.md', 'skills/cobrar-ci/SKILL.md'])
  assert.match(r.time.diff, /\+name: cobrar-ci/)
  assert.match(r.time.diff, /"name": "cobrar-ci"/)
  assert.match(r.time.diff, /`jira`, `cobrar-ci`/)
  // Nada foi para o "GitHub" ainda.
  assert.equal(remoteHead(), head0)
  assert.ok(!branches().includes('paulooza/'))
  // Continua preparado ao abrir a tela de novo.
  assert.equal((await team.draft())?.branch, r.time.branch)
  // Só depois da confirmação.
  const sent = await team.push(r.time.branch)
  assert.match(sent.url, /compare\/main\.\.\.paulooza%2Fskill-cobrar-ci/)
  assert.ok(branches().includes(r.time.branch))
  assert.equal(remoteHead(), head0, 'a principal do time não muda (vira PR)')
  assert.equal(await team.draft(), null)

  // Descartar: nada vai.
  await svc.add(ctx, { kind: 'skill', nome: 'Outra', descricao: 'x', corpo: 'y', destino: { tipo: 'time' } })
  await team.discard()
  assert.equal(await team.draft(), null)
  assert.ok(!branches().includes('skill-outra'))
  assert.equal(proposeMessage([' M skills/aws/SKILL.md']), 'feat(skills): atualiza aws')
})

test('catalog.json do time: entra só a entrada nova, sem reformatar o arquivo', () => {
  const raw = '{\n  "commands": [],\n  "skills": [\n    {\n      "name": "aws",\n      "credentials": ["AWS CLI", "SSO"],\n      "tools": ["bash/aws-cli"]\n    }\n  ]\n}\n'
  const next = addToCatalog(raw, { name: 'nova', title: 'Nova', description: 'Faz "x"', credentials: [], tools: [] })
  assert.ok(next.startsWith(raw.slice(0, raw.indexOf('    }') + 5)), 'o que existia fica igual, byte a byte')
  assert.deepEqual(JSON.parse(next).skills.map((s: { name: string }) => s.name), ['aws', 'nova'])
  assert.match(next, /\n    \{\n      "name": "nova",\n      "title": "Nova",/)
  assert.equal(addToCatalog(next, { name: 'nova', title: '', description: '', credentials: [], tools: [] }), next)
  assert.deepEqual(JSON.parse(addToCatalog('{"skills": []}', { name: 'a', title: 'A', description: '', credentials: [], tools: [] })).skills[0].name, 'a')
})

test('instalar de um repositório git: skills e agentes soltos, copiados para o destino', async () => {
  const { svc, ctx, perfil, root } = setup()
  const repo = join(root, 'repo-skills')
  write(join(repo, 'skills', 'clima', 'SKILL.md'), '---\nname: clima\ndescription: Previsão do tempo\n---\nx')
  write(join(repo, 'skills', 'clima', '.env'), 'TOKEN=1')
  write(join(repo, 'agents', 'meteorologista.md'), '---\nname: meteorologista\ndescription: Fala do tempo\n---\nx')
  gitIn(repo, 'init', '-b', 'main')
  gitIn(repo, 'add', '-A')
  gitIn(repo, 'commit', '-m', 'x')
  const scan = await svc.scanRepo(ctx, repo)
  assert.equal(scan.tipo, 'itens')
  assert.deepEqual(scan.itens.map((i) => `${i.kind}:${i.name}`).sort(), ['agente:meteorologista', 'skill:clima'])
  const r = await svc.installRepo(ctx, { token: scan.token, itens: scan.itens.map((i) => i.id), destino: { tipo: 'perfil' } })
  assert.deepEqual(r.erros, [])
  assert.ok(existsSync(join(perfil, 'skills', 'clima', 'SKILL.md')) && !existsSync(join(perfil, 'skills', 'clima', '.env')))
  assert.ok(existsSync(join(perfil, 'agents', 'meteorologista.md')))
})

test('repositório do time: aceita dono/nome e URLs do GitHub, recusa o resto', () => {
  assert.equal(parseTeamRepo('acme/agent-skills'), 'acme/agent-skills')
  assert.equal(parseTeamRepo(' https://github.com/acme/agent-skills.git '), 'acme/agent-skills')
  assert.equal(parseTeamRepo('git@github.com:acme/agent-skills.git'), 'acme/agent-skills')
  assert.equal(parseTeamRepo('https://github.com/acme/agent-skills/'), 'acme/agent-skills')
  assert.equal(parseTeamRepo('acme'), null)
  assert.equal(parseTeamRepo('acme/skills; rm -rf ~'), null)
  assert.equal(parseTeamRepo('https://gitlab.com/acme/skills'), null)
})
