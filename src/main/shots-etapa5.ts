// Capturas da etapa 5 com o motor e o Claude Code de verdade (conversas curtas):
// cópia isolada automática e "Pronto, acabamos" com memória.
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa5 PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_SHOTS_PESSOAL_DIR=<CLAUDE_CONFIG_DIR já logado para a conta do Pessoal>
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo, dataDir } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Conv = { id: string; title: string; status: string; cwd?: string; copias?: { caminho: string; branch: string }[] }
type Proj = { id: string; name: string; conversations: Conv[]; archived: Conv[] }
type Prof = { id: string; account: { conectada: boolean | null }; projects: Proj[] }
type Msg = { role: string; streaming?: boolean; text: string }

export async function takeEtapa5Screenshots(win: BrowserWindow, outDir: string): Promise<void> {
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
  const findConv = async (id: string): Promise<Conv & { archived: boolean }> => {
    for (const p of (await profiles()).flatMap((x) => x.projects)) {
      const a = p.conversations.find((c) => c.id === id)
      if (a) return { ...a, archived: false }
      const b = p.archived.find((c) => c.id === id)
      if (b) return { ...b, archived: true }
    }
    throw new Error(`conversa ${id} sumiu`)
  }
  const select = (selection: unknown): Promise<unknown> =>
    js(`window.__paulooza.select(${JSON.stringify({ profile: 'pessoal', selection })})`)
  const turnDone = async (id: string, timeout = 180_000): Promise<void> => {
    const start = Date.now()
    for (;;) {
      const conv = await findConv(id)
      const msgs = await api<Msg[]>('GET', `/conversas/${id}/mensagens`)
      const last = msgs[msgs.length - 1]
      if (conv.status !== 'trabalhando' && last && last.role === 'claude' && !last.streaming) break
      if (Date.now() - start > timeout) throw new Error('tempo esgotado esperando o fim do turno')
      await wait(400)
    }
    await wait(900)
  }
  const check = (ok: boolean, what: string): void => {
    console.log(ok ? 'ok   ' : 'FALHOU', what)
    if (!ok) throw new Error(what)
  }

  const pessoalDir = process.env.PAULOOZA_SHOTS_PESSOAL_DIR
  if (pessoalDir) await api('PATCH', '/perfis/pessoal', { accountMode: 'pasta', configDir: pessoalDir })
  for (let i = 0; i < 80 && (await profiles()).find((p) => p.id === 'pessoal')!.account.conectada === null; i++) await wait(250)

  // Pasta-raiz de teste com um repositório git de verdade e um remoto (nada nas pastas do Paulo).
  const raiz = join(dataDir(), 'projetos')
  const repo = join(raiz, 'site-vinhos')
  const remoto = join(dataDir(), 'remotos', 'site-vinhos.git')
  mkdirSync(repo, { recursive: true })
  mkdirSync(remoto, { recursive: true })
  const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8' }).trim()
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', remoto])
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 'paulooza@local')
  git(repo, 'config', 'user.name', 'Paulooza')
  writeFileSync(join(repo, 'index.html'), '<h1>Vinhos da casa</h1>\n<p>Tintos, brancos e rosés.</p>\n')
  writeFileSync(join(repo, 'README.md'), '# Site dos vinhos\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'primeira versão')
  git(repo, 'remote', 'add', 'origin', remoto)
  git(repo, 'push', '-q', 'origin', 'main')
  await api('PATCH', '/perfis/pessoal', { roots: [raiz] })
  const site = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Site dos vinhos' })
  await api('PATCH', `/projetos/${site.id}`, { pastas: [repo] })

  // 1. Conversa A: primeira na pasta, fica com a original.
  const a = await api<Conv>('POST', `/projetos/${site.id}/conversas`)
  await api('PATCH', `/conversas/${a.id}`, { title: 'Página de harmonização' })
  await api('POST', `/conversas/${a.id}/mensagens`, {
    text:
      'No site-vinhos, leia o index.html e diga em uma frase o que a página mostra. ' +
      'Decidimos que o site vai ganhar uma página de harmonização (vinho e prato); fica pendente escrever os textos. Não edite nada.'
  })
  await turnDone(a.id)
  check((await findConv(a.id)).cwd === repo, 'A roda na pasta original')

  // 2. Conversa B na mesma pasta: ganha uma cópia isolada, com aviso.
  const b = await api<Conv>('POST', `/projetos/${site.id}/conversas`)
  await api('PATCH', `/conversas/${b.id}`, { title: 'Trocar a fonte do título' })
  await api('POST', `/conversas/${b.id}/mensagens`, { text: 'Em que pasta e em que branch você está? Responda em uma frase, sem editar nada.' })
  await turnDone(b.id)
  const bv = await findConv(b.id)
  check(!!bv.copias?.length && bv.cwd === bv.copias[0].caminho, 'B roda numa cópia isolada')
  check(git(repo, 'worktree', 'list').includes(bv.copias![0].caminho), 'a cópia é uma worktree do repositório')
  await select({ kind: 'conversa', id: b.id })
  await until(`!!document.querySelector('.copy-tag') && !!document.querySelector('.msg-notice')`)
  await shot('copia-isolada')
  await shot('copia-isolada-escuro', 'dark')

  // 3. Pronto, acabamos em B com trabalho não commitado na cópia: avisa antes de apagar.
  writeFileSync(join(bv.copias![0].caminho, 'titulo.css'), 'h1 { font-family: Georgia, serif; }\n')
  await js(`document.querySelector('.topbar-done').click()`)
  await until(`!!document.querySelector('.close-steps')`)
  await shot('encerrar-passos')
  await js(`document.querySelector('.modal .btn-primary').click()`)
  await until(`!!document.querySelector('.close-risks')`, 30_000)
  await shot('encerrar-riscos')
  await js(`document.querySelector('.modal .btn-danger').click()`)
  await until(`!!document.querySelector('.close-working')`, 10_000)
  await shot('encerrar-escrevendo')
  await until(`!document.querySelector('.modal')`, 200_000)
  const bClosed = await findConv(b.id)
  check(bClosed.archived, 'B arquivada')
  check(!git(repo, 'worktree', 'list').includes(bv.copias![0].caminho), 'cópia de B apagada')
  check(git(repo, 'branch', '--list', bv.copias![0].branch) === '', 'branch de B (sem commits) apagada')

  // 4. Pronto, acabamos em A: memória escrita, pasta original liberada.
  await select({ kind: 'conversa', id: a.id })
  await until(`!!document.querySelector('.topbar-done:not(:disabled)')`)
  await js(`document.querySelector('.topbar-done').click()`)
  await until(`!!document.querySelector('.close-steps')`)
  await js(`document.querySelector('.modal .btn-primary').click()`)
  await until(`!document.querySelector('.modal')`, 200_000)
  check((await findConv(a.id)).archived, 'A arquivada')
  await until(`!!document.querySelector('.archived-bar') && !!document.querySelector('.notice-md')`)
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('arquivada-com-memoria')
  await shot('arquivada-com-memoria-escuro', 'dark')
  const mem = await api<{ texto: string }>('GET', `/projetos/${site.id}/memoria`)
  check(/Página de harmonização/.test(mem.texto) && /Trocar a fonte/.test(mem.texto), 'memória tem as duas conversas')

  // 5. Memória nas configurações do projeto.
  await js(`document.querySelector('[title="Configurações de Site dos vinhos"]').click()`)
  await until(`!!document.querySelector('.memory-box')`)
  await js(`document.querySelector('.memory-box').scrollIntoView()`)
  await shot('memoria-nas-configuracoes')
  await js(`document.querySelector('.modal-head .icon-btn').click()`)

  // 6. Reabrir como conversa nova: já com a memória, e a pasta original está livre.
  await until(`!!document.querySelector('.archived-bar .btn')`)
  await js(`document.querySelector('.archived-bar .btn').click()`)
  await until(`document.querySelector('.center')?.dataset.conversation !== ${JSON.stringify(a.id)}`)
  const c = await js<string>(`document.querySelector('.center').dataset.conversation`)
  await api('POST', `/conversas/${c}/mensagens`, {
    text: 'Pela memória do projeto, o que ficou pendente? Responda em uma frase, sem usar ferramentas.'
  })
  await turnDone(c)
  const cv = await findConv(c)
  check(cv.cwd === repo && !cv.copias?.length, 'conversa reaberta pega a pasta original (livre)')
  const resp = (await api<Msg[]>('GET', `/conversas/${c}/mensagens`)).filter((m) => m.role === 'claude').pop()?.text ?? ''
  console.log('resposta da reaberta:', resp)
  check(/harmoniza/i.test(resp), 'a reaberta leu a memória')
  await shot('reaberta-com-memoria')
  app.exit(0)
}
