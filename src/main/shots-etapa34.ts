// Capturas das etapas 3 e 4 com o motor e o Claude Code de verdade (conversas curtas).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa3|etapa4 PAULOOZA_DATA_DIR=<dados>
//   PAULOOZA_SHOTS_PESSOAL_DIR=<CLAUDE_CONFIG_DIR já logado para simular a conta do Pessoal>
//   PAULOOZA_SHOTS_TRABALHO_PADRAO=1  usa a conta já logada no Mac no Trabalho (duas contas ao mesmo tempo)
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo, dataDir } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Conv = { id: string; title: string; status: string; placement?: { kind: string } }
type Proj = { id: string; name: string; fixed?: boolean; pastas: string[]; conversations: Conv[] }
type Prof = { id: string; account: { conectada: boolean | null; mode: string }; projects: Proj[] }
type Msg = { role: string; streaming?: boolean }

export async function takeEtapa34Screenshots(win: BrowserWindow, outDir: string, set: string): Promise<void> {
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
    await wait(600)
    win.webContents.invalidate()
    await wait(200)
    await win.webContents.capturePage()
    await wait(150)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('screenshot', name)
  }
  const profiles = (): Promise<Prof[]> => api<Prof[]>('GET', '/perfis')
  const select = (profile: string, selection?: unknown): Promise<unknown> =>
    js(`window.__paulooza.select(${JSON.stringify({ profile, selection })})`)
  const accountKnown = async (id: string): Promise<void> => {
    for (let i = 0; i < 80; i++) {
      const p = (await profiles()).find((x) => x.id === id)
      if (p && p.account.conectada !== null) return
      await wait(250)
    }
  }
  const turnDone = async (conversationId: string, timeout = 180_000): Promise<void> => {
    const start = Date.now()
    for (;;) {
      const conv = (await profiles())
        .flatMap((p) => p.projects)
        .flatMap((p) => p.conversations)
        .find((c) => c.id === conversationId)
      const msgs = await api<Msg[]>('GET', `/conversas/${conversationId}/mensagens`)
      const last = msgs[msgs.length - 1]
      if (conv && conv.status !== 'trabalhando' && last && last.role !== 'paulo' && !last.streaming) break
      if (Date.now() - start > timeout) throw new Error('tempo esgotado esperando o fim do turno')
      await wait(400)
    }
    await wait(900)
  }
  const typeInto = async (selector: string, text: string): Promise<void> => {
    await js(`(() => {
      const ta = document.querySelector(${JSON.stringify(selector)})
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(ta, ${JSON.stringify(text)})
      ta.dispatchEvent(new Event('input', { bubbles: true }))
    })()`)
    await wait(200)
  }

  const pessoalDir = process.env.PAULOOZA_SHOTS_PESSOAL_DIR
  if (pessoalDir) await api('PATCH', '/perfis/pessoal', { accountMode: 'pasta', configDir: pessoalDir })

  if (set === 'etapa3') {
    await api('PATCH', '/perfis/pessoal', {
      instructions: 'Responda em português, curto e direto.\nNo Paulooza, textos sem emoji.'
    })
    await accountKnown('pessoal')
    await accountKnown('trabalho')

    // 1. Tela de perfil com a conta conectada e sem conta.
    await select('pessoal', { kind: 'perfil' })
    await until(`!!document.querySelector('.account-card.is-on')`)
    await shot('perfil-pessoal')
    await shot('perfil-pessoal-escuro', 'dark')
    await select('trabalho', { kind: 'perfil' })
    await until(`!!document.querySelector('.account-card') && !document.querySelector('.account-card.is-on')`)
    await shot('perfil-trabalho-sem-conta')

    // 2. Conectar: o login do Claude Code abre no navegador; a tela espera.
    await js(`document.querySelector('.account-actions .btn').click()`)
    await until(`!!document.querySelector('.account-login a')`, 30_000)
    await shot('perfil-trabalho-conectando')
    await js(`[...document.querySelectorAll('.account-login .link-btn')].find((b) => b.textContent === 'Cancelar').click()`)
    await until(`!document.querySelector('.account-login')`, 15_000)

    if (process.env.PAULOOZA_SHOTS_TRABALHO_PADRAO) {
      // 3. Duas contas ao mesmo tempo: Trabalho com a conta já logada no Mac, Pessoal com a sua.
      await api('PATCH', '/perfis/trabalho', { accountMode: 'padrao' })
      await accountKnown('trabalho')
      await until(`!!document.querySelector('.account-card.is-on')`)
      await shot('perfil-trabalho-conta-do-mac')
      const all = await profiles()
      const conversas = (id: string): string => all.find((p) => p.id === id)!.projects.find((p) => p.fixed)!.id
      const a = await api<Conv>('POST', `/projetos/${conversas('pessoal')}/conversas`)
      const b = await api<Conv>('POST', `/projetos/${conversas('trabalho')}/conversas`)
      await Promise.all([
        api('POST', `/conversas/${a.id}/mensagens`, { text: 'Em uma frase: qual conta do Claude está rodando esta conversa? Diga só o tipo de plano se souber.' }),
        api('POST', `/conversas/${b.id}/mensagens`, { text: 'Responda só: pronto, rodando no Trabalho.' })
      ])
      await select('pessoal', { kind: 'conversa', id: a.id })
      await until(`!!document.querySelector('.topbar-status .status-working')`, 30_000)
      await shot('duas-contas-ao-mesmo-tempo')
      await Promise.all([turnDone(a.id), turnDone(b.id)])
      // As duas esperam o Paulo: o contador de cada perfil na barra da esquerda.
      await select('pessoal', { kind: 'inicio' })
      await shot('troca-perfil-pessoal')
      await select('trabalho', { kind: 'conversa', id: b.id })
      await until(`!!document.querySelector('.msg-claude')`)
      await shot('troca-perfil-trabalho')
    }
    app.exit(0)
    return
  }

  // ---------- etapa 4: o "+" inteligente ----------
  await accountKnown('pessoal')
  const send = async (): Promise<void> => {
    await until(`!!document.querySelector('.send:not(.stop):not(:disabled)')`, 30_000)
    await js(`document.querySelector('.send:not(.stop)').click()`)
  }
  const plus = async (text: string): Promise<Conv> => {
    await until(`!!document.querySelector('.new-conv')`)
    await select('pessoal', { kind: 'inicio' })
    await js(`document.querySelector('.new-conv').click()`)
    await until(`!!document.querySelector('.new-view .composer-input')`)
    await typeInto('.new-view .composer-input', text)
    await send()
    await until(`!!document.querySelector('.new-view.deciding')`, 10_000)
    await shot('mais-decidindo')
    await until(`!!document.querySelector('.placement-line')`, 120_000)
    const id = await js<string>(`document.querySelector('.center')?.dataset.conversation ?? ''`)
    const conv = (await profiles()).flatMap((p) => p.projects).flatMap((p) => p.conversations).find((c) => c.id === id)!
    return conv
  }

  // Pasta-raiz de teste (nada é criado nas pastas de verdade do Paulo).
  const raiz = join(dataDir(), 'projetos')
  for (const repo of ['site-vinhos', 'drum-game', 'roomia', 'copiloto-reuniao']) mkdirSync(join(raiz, repo, '.git'), { recursive: true })
  writeFileSync(join(raiz, 'site-vinhos', 'index.html'), '<h1>Vinhos da casa</h1>\n')
  writeFileSync(join(raiz, 'site-vinhos', 'README.md'), '# Site dos vinhos\n')
  await api('PATCH', '/perfis/pessoal', { roots: [raiz] })
  // Uma frente que já existe, com pasta, para o "+" achar.
  const site = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Site dos vinhos' })
  await api('PATCH', `/projetos/${site.id}`, { pastas: [join(raiz, 'site-vinhos')] })
  await wait(500)

  // 1. Frente que já existe.
  const c1 = await plus('No site dos vinhos, qual arquivo tem a página inicial? Só olhe a lista de arquivos e responda em uma frase.')
  await turnDone(c1.id)
  await shot('mais-projeto-existente')

  // 2. Frente nova: cria o projeto com nome tirado da mensagem.
  const c2 = await plus('Quero começar a planejar uma horta de temperos na varanda. Por enquanto só me diga, em duas frases, por onde começar.')
  await turnDone(c2.id)
  await shot('mais-projeto-novo')

  // 3. Ação rápida: fica em Conversas.
  const c3 = await plus('Quanto é 17% de 2.340? Só o número.')
  await turnDone(c3.id)
  await shot('mais-conversas')

  // 4. "+" ao lado de um projeto: nasce direto ali; a pasta vem da mensagem (só nas raízes).
  await select('pessoal', { kind: 'inicio' })
  await until(`!!document.querySelector('[title="Nova conversa em Site dos vinhos"]')`)
  await js(`document.querySelector('[aria-label="Nova conversa"][title="Nova conversa em Site dos vinhos"]').click()`)
  await until(`!!document.querySelector('.center[data-conversation] .composer-input')`)
  await typeInto('.composer-input', 'Compare os arquivos do site-vinhos com os do roomia. Só liste o que tem em cada pasta, sem abrir nada.')
  await send()
  const c4 = await js<string>(`document.querySelector('.center').dataset.conversation`)
  await turnDone(c4)
  await shot('mais-do-projeto')

  // 5. "mudar": menu para levar a conversa para outro projeto.
  await select('pessoal', { kind: 'conversa', id: c3.id })
  await until(`!!document.querySelector('.placement-line')`)
  await js(`document.querySelector('.placement-line .link-btn').click()`)
  await until(`!!document.querySelector('.menu')`)
  await shot('mais-mudar')
  await js(`document.querySelector('.placement-line .link-btn').click()`)

  // 6. Renomear com dois cliques na lateral.
  await js(`(() => {
    const row = document.querySelector('.row.selected .row-title')
    row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
  })()`)
  await until(`!!document.querySelector('.row-rename')`)
  await shot('renomear-na-lateral')
  app.exit(0)
}
