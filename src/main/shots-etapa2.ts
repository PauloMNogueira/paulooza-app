// Capturas da etapa 2 com o motor e o Claude Code de verdade (conversas curtas).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa2 PAULOOZA_SHOTS_STEP=1|2 PAULOOZA_DATA_DIR=<dados>
// Passo 1: streaming com markdown, pedido de permissão e anexo de imagem.
// Passo 2 (depois de fechar e reabrir o app): a conversa do passo 1 retomada.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { engineInfo, dataDir } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function takeEtapa2Screenshots(win: BrowserWindow, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  // A janela de captura não recebe teclado nem mouse de quem estiver usando o Mac.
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
    await wait(500)
    win.webContents.invalidate()
    await wait(200)
    await win.webContents.capturePage()
    await wait(150)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('screenshot', name)
  }
  const select = async (conversationId: string): Promise<void> => {
    await js(`window.__paulooza.select({ profile: 'pessoal', conversationId: ${JSON.stringify(conversationId)} })`)
    await until(`!!document.querySelector('.composer-input')`)
    await wait(600)
  }
  const type = async (text: string): Promise<void> => {
    await js(`(() => {
      const ta = document.querySelector('.composer-input')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(text)})
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await wait(200)
  }
  const send = async (): Promise<void> => {
    await until(`!!document.querySelector('.send:not(.stop):not(:disabled)')`, 30_000)
    await js(`document.querySelector('.send:not(.stop)').click()`)
    await until(`!!document.querySelector('.topbar-status .status-working')`, 30_000)
  }
  type Msg = { role: string; streaming?: boolean; permission?: { state: string } }
  /** O turno acabou: o motor não está mais trabalhando e a última mensagem é a resposta final. */
  const turnDone = async (conversationId: string, timeout = 180_000): Promise<void> => {
    const start = Date.now()
    for (;;) {
      const profiles = await api<Profiles>('GET', '/perfis')
      const conv = profiles.flatMap((p) => p.projects).flatMap((p) => p.conversations).find((c) => c.id === conversationId) as
        | { status: string }
        | undefined
      const msgs = await api<Msg[]>('GET', `/conversas/${conversationId}/mensagens`)
      const last = msgs[msgs.length - 1]
      if (conv && conv.status !== 'trabalhando' && last?.role === 'claude' && !last.streaming) break
      if (Date.now() - start > timeout) throw new Error('tempo esgotado esperando o fim do turno')
      await wait(400)
    }
    await wait(900)
  }

  type Profiles = { id: string; projects: { id: string; name: string; fixed?: boolean; conversations: { id: string; title: string }[] }[] }[]
  const statePath = join(dataDir(), 'shots-etapa2.json')
  const step = process.env.PAULOOZA_SHOTS_STEP ?? '1'

  if (step === '1') {
    // Projeto de demonstração numa pasta própria, no modo "perguntar".
    const demo = join(dataDir(), 'demo', 'padaria')
    mkdirSync(demo, { recursive: true })
    writeFileSync(join(demo, 'README.md'), '# Site da padaria\n\nCardápio e horários da padaria do bairro.\n')
    const project = await api<{ id: string }>('POST', '/perfis/pessoal/projetos', { name: 'Site da padaria' })
    await api('PATCH', `/projetos/${project.id}`, { pasta: demo, permissionMode: 'perguntar' })
    const profiles = await api<Profiles>('GET', '/perfis')
    const conversas = profiles.find((p) => p.id === 'pessoal')!.projects.find((p) => p.fixed)!

    // 1. Streaming com markdown e bloco de código.
    const a = await api<{ id: string }>('POST', `/projetos/${conversas.id}/conversas`)
    await select(a.id)
    await type(
      'Explique em 3 tópicos curtos o que é uma worktree do git e mostre um exemplo de comando num bloco de código bash. Seja breve.'
    )
    await send()
    await until(`(document.querySelector('.msg-claude.streaming')?.innerText.length ?? 0) > 120`, 60_000)
    await shot('conversa-streaming')
    await turnDone(a.id)
    await shot('conversa-markdown')
    await shot('conversa-markdown-escuro', 'dark')

    // 2. Pedido de permissão em botões.
    const b = await api<{ id: string }>('POST', `/projetos/${project.id}/conversas`)
    await select(b.id)
    await type('Rode o comando `curl -sI https://example.com | head -1` e me diga só o status HTTP.')
    await send()
    await until(`!!document.querySelector('.msg-permission:not(.resolved)')`, 60_000)
    await wait(400)
    await shot('permissao-pedido')
    await js(`document.querySelector('.msg-permission:not(.resolved) .btn-primary').click()`)
    await turnDone(b.id)
    await js(`document.querySelector('.tool-line')?.click()`)
    await wait(400)
    await shot('permissao-respondida')

    // 3. Anexo de imagem (pelo mesmo caminho do botão de anexar).
    const c = await api<{ id: string }>('POST', `/projetos/${conversas.id}/conversas`)
    await select(c.id)
    const png = readFileSync(resolve(process.env.PAULOOZA_SHOTS_IMAGE ?? 'docs/etapa1/lava-claro.png')).toString('base64')
    await js(`(async () => {
      const bytes = Uint8Array.from(atob(${JSON.stringify(png)}), (ch) => ch.charCodeAt(0))
      const dt = new DataTransfer()
      dt.items.add(new File([bytes], 'tela-etapa1.png', { type: 'image/png' }))
      const input = document.querySelector('.composer input[type=file]')
      input.files = dt.files
      input.dispatchEvent(new Event('change', { bubbles: true }))
    })()`)
    await until(`!!document.querySelector('.composer .thumb-image') && !document.querySelector('.composer .thumb-enviando')`, 30_000)
    await type('O que aparece nesta captura de tela? Responda em duas frases.')
    await wait(300)
    await shot('anexo-antes-de-enviar')
    await send()
    await turnDone(c.id)
    await shot('anexo-imagem')

    writeFileSync(statePath, JSON.stringify({ resume: a.id }))
    app.exit(0)
    return
  }

  if (!existsSync(statePath)) throw new Error('rode o passo 1 antes')

  // Passo 3 (sem gastar cota): menu do "+" e configurações do projeto.
  if (step === '3') {
    await js(`window.__paulooza.select({ profile: 'pessoal' })`)
    await until(`!!document.querySelector('.new-conv')`)
    await js(`document.querySelector('.new-conv').click()`)
    await until(`!!document.querySelector('.menu')`)
    await shot('menu-novo')
    await js(`document.querySelector('.new-conv').click()`)
    await js(`document.querySelector('[aria-label="Configurações do projeto"]').click()`)
    await until(`!!document.querySelector('.modal')`)
    await shot('projeto-configuracoes')
    app.exit(0)
    return
  }

  // Passo 2: o app foi fechado e reaberto. A conversa continua de onde parou.
  const { resume } = JSON.parse(readFileSync(statePath, 'utf8')) as { resume: string }
  await select(resume)
  await shot('retomada-ao-reabrir')
  await type('Qual foi a primeira coisa que eu te pedi nesta conversa? Responda em uma frase.')
  await send()
  await turnDone(resume)
  await shot('retomada-resposta')
  app.exit(0)
}
