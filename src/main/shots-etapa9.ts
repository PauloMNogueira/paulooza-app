// Capturas da etapa 9 com o motor e o Claude Code de verdade: workers e Painel em quadro.
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa9 PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_SHOTS_PESSOAL_DIR=<CLAUDE_CONFIG_DIR já logado para a conta do Pessoal>
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Conv = { id: string; title: string; status: string; workers?: { id: string; title: string; status: string; agent: string }[] }
type Proj = { id: string; name: string; conversations: Conv[] }
type Prof = { id: string; account: { conectada: boolean | null }; projects: Proj[] }
type Msg = { role: string; streaming?: boolean; text: string }

export async function takeEtapa9Screenshots(win: BrowserWindow, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  win.setFocusable(false)
  win.setIgnoreMouseEvents(true)
  win.showInactive()
  await wait(1200)
  const { url, token } = await engineInfo()
  const api = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const res = await fetch(`${url}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
    if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${await res.text()}`)
    return (res.status === 204 || res.status === 202 ? undefined : await res.json()) as T
  }
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  const until = async (code: string, timeout = 120_000): Promise<void> => {
    const start = Date.now()
    while (!(await js<boolean>(code))) {
      if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando: ${code}`)
      await wait(250)
    }
  }
  const shot = async (name: string, theme: 'light' | 'dark' = 'light'): Promise<void> => {
    nativeTheme.themeSource = theme
    await wait(600)
    win.webContents.invalidate()
    await wait(200)
    await win.webContents.capturePage()
    await wait(150)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('screenshot', name)
  }
  const profiles = (): Promise<Prof[]> => api<Prof[]>('GET', '/perfis')
  const findConv = async (id: string): Promise<Conv> => {
    const c = (await profiles()).flatMap((p) => p.projects).flatMap((p) => p.conversations).find((x) => x.id === id)
    if (!c) throw new Error(`conversa ${id} sumiu`)
    return c
  }
  const select = (selection: unknown): Promise<unknown> =>
    js(`window.__paulooza.select(${JSON.stringify({ profile: 'pessoal', selection })})`)
  const check = (ok: boolean, what: string): void => {
    console.log(ok ? 'ok   ' : 'FALHOU', what)
    if (!ok) throw new Error(what)
  }

  const pessoalDir = process.env.PAULOOZA_SHOTS_PESSOAL_DIR
  if (pessoalDir) await api('PATCH', '/perfis/pessoal', { accountMode: 'pasta', configDir: pessoalDir })
  for (let i = 0; i < 80 && (await profiles()).find((p) => p.id === 'pessoal')!.account.conectada === null; i++) await wait(250)
  await js(`window.__paulooza.select({ profile: 'pessoal' })`)

  const turnDone = async (id: string, after: number, timeout = 180_000): Promise<void> => {
    const start = Date.now()
    for (;;) {
      const conv = await findConv(id)
      const msgs = await api<Msg[]>('GET', `/conversas/${id}/mensagens`)
      const last = msgs[msgs.length - 1]
      if (msgs.length > after && conv.status !== 'trabalhando' && last?.role === 'claude' && !last.streaming) break
      if (Date.now() - start > timeout) throw new Error('tempo esgotado esperando o fim do turno')
      await wait(500)
    }
    await wait(800)
  }
  const say = async (id: string, text: string): Promise<void> => {
    const n = (await api<Msg[]>('GET', `/conversas/${id}/mensagens`)).length
    await api('POST', `/conversas/${id}/mensagens`, { text, attachmentIds: [] })
    await turnDone(id, n + 1)
  }

  // Repositório de teste com um agente do projeto (nada nas pastas do Paulo).
  const raiz = join(dataDir(), 'projetos')
  const repo = join(raiz, 'site-vinhos')
  mkdirSync(join(repo, '.claude', 'agents'), { recursive: true })
  writeFileSync(join(repo, 'index.html'), '<h1>Vinhos da casa</h1>\n<p>Tintos, brancos e rosés.</p>\n')
  writeFileSync(join(repo, 'README.md'), '# Site dos vinhos\n\nPágina única com a carta de vinhos.\n')
  writeFileSync(
    join(repo, '.claude', 'agents', 'revisor.md'),
    '---\nname: revisor\ndescription: Revisa textos e HTML e aponta problemas, sem editar.\ntools: Read, Glob, Grep\n---\nVocê é o Revisor. Leia, aponte no máximo 3 problemas em tópicos curtos e não edite nada.\n'
  )
  const git = (...a: string[]): string => execFileSync('git', ['-C', repo, ...a], { encoding: 'utf8' }).trim()
  git('init', '-q', '-b', 'main')
  git('add', '.')
  git('-c', 'user.name=Paulooza', '-c', 'user.email=paulooza@local', 'commit', '-qm', 'primeira versão')
  await api('PATCH', '/perfis/pessoal', { roots: [raiz] })
  const site = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Site dos vinhos' })
  await api('PATCH', `/projetos/${site.id}`, { pastas: [repo] })

  // 1. A conversa abre um worker com o agente do projeto; o resultado volta sozinho.
  const c = await api<Conv>('POST', `/projetos/${site.id}/conversas`)
  await api('PATCH', `/conversas/${c.id}`, { title: 'Carta de vinhos nova' })
  const n0 = (await api<Msg[]>('GET', `/conversas/${c.id}/mensagens`)).length
  await api('POST', `/conversas/${c.id}/mensagens`, {
    text:
      'Abra um worker chamado "revisar a página", com o agente revisor, para revisar o index.html. ' +
      'Só abra o worker e confirme em uma frase; não leia o arquivo você mesmo.',
    attachmentIds: []
  })
  const start = Date.now()
  for (;;) {
    const msgs = await api<Msg[]>('GET', `/conversas/${c.id}/mensagens`)
    const i = msgs.findIndex((m) => m.role === 'worker' && /terminou/.test(m.text))
    if (i >= 0 && msgs.slice(i).some((m) => m.role === 'claude' && !m.streaming) && (await findConv(c.id)).status !== 'trabalhando') break
    if (Date.now() - start > 240_000) throw new Error('o worker não voltou')
    await wait(1000)
  }
  check((await api<Msg[]>('GET', `/conversas/${c.id}/mensagens`)).length > n0, 'o resultado do worker voltou para a conversa')
  const w = (await findConv(c.id)).workers?.[0]
  check(!!w && w.agent === 'revisor', `worker "${w?.title}" com o agente ${w?.agent}`)

  // 2. Painel: o Claude registra tarefas, um teste e uma nota.
  await say(
    c.id,
    'No Painel: crie as tarefas "Trocar as fotos dos rótulos" (A fazer), "Escrever a seção de espumantes" (Em andamento) e "Aprovar os preços com o Paulo" (Esperando você); ' +
      'registre os testes "página abre no celular" (passou) e "links da carta" (pendente); e nas notas escreva "Lançamento previsto para sexta." Confirme em uma frase.'
  )
  await select({ kind: 'conversa', id: c.id })
  await until(`!!document.querySelector('.worker-row') && !!document.querySelector('.msg-worker')`)
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('worker-resultado')
  await shot('worker-resultado-escuro', 'dark')

  // 3. O worker aberto: caminho "conversa / worker | agente".
  await select({ kind: 'worker', id: w!.id, parentId: c.id })
  await until(`!!document.querySelector('.breadcrumb')`)
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('worker-aberto')

  // 4. O Painel em quadro.
  await select({ kind: 'painel', projectId: site.id })
  await until(`document.querySelectorAll('.board-card').length >= 4`)
  await shot('painel-quadro')
  await shot('painel-quadro-escuro', 'dark')
  app.exit(0)
}
