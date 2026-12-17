// Capturas do seletor de modelo, com o motor de verdade (sem mandar mensagem: não gasta cota).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=modelo PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_SHOTS_PESSOAL_DIR=<CLAUDE_CONFIG_DIR já logado para a conta do Pessoal>
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Conv = { id: string; title: string; modelo?: string }
type Proj = { id: string; name: string; conversations: Conv[] }
type Prof = { id: string; projects: Proj[] }

export async function takeModeloScreenshots(win: BrowserWindow, outDir: string): Promise<void> {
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
  const until = async (code: string, timeout = 30_000): Promise<void> => {
    const start = Date.now()
    while (!(await js<boolean>(code))) {
      if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando: ${code}`)
      await wait(200)
    }
  }
  const shot = async (name: string, theme: 'light' | 'dark' = 'light'): Promise<void> => {
    nativeTheme.themeSource = theme
    await wait(700)
    win.webContents.invalidate()
    await wait(200)
    await win.webContents.capturePage()
    await wait(150)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('screenshot', name)
  }
  const check = (ok: boolean, what: string): void => {
    console.log(ok ? 'ok   ' : 'FALHOU', what)
    if (!ok) throw new Error(what)
  }
  const select = (selection: unknown): Promise<unknown> =>
    js(`window.__paulooza.select(${JSON.stringify({ profile: 'pessoal', selection })})`)
  const findConv = async (id: string): Promise<Conv | undefined> =>
    (await api<Prof[]>('GET', '/perfis')).flatMap((p) => p.projects).flatMap((p) => p.conversations).find((c) => c.id === id)

  const pessoalDir = process.env.PAULOOZA_SHOTS_PESSOAL_DIR
  if (pessoalDir) await api('PATCH', '/perfis/pessoal', { accountMode: 'pasta', configDir: pessoalDir })

  const modelos = await api<{ value: string; nome: string; outro: boolean }[]>('GET', '/perfis/pessoal/modelos')
  check(modelos.length > 0 && modelos[0].value === '', `lista de modelos da conta (${modelos.filter((m) => !m.outro).map((m) => m.nome).join(', ')})`)

  const proj = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Paulooza' })
  const conv = await api<Conv>('POST', `/projetos/${proj.id}/conversas`)
  await api('PATCH', `/conversas/${conv.id}`, { title: 'Escolher o modelo' })

  await select({ kind: 'conversa', id: conv.id })
  await until(`!!document.querySelector('.model-chip')`)
  check((await js<string>(`document.querySelector('.model-chip').textContent`)).includes('Opus'), 'sem escolha, o botão mostra o padrão da conta')
  await shot('01-botao-padrao')

  // Abre o menu (o clique de verdade não chega: a janela ignora o mouse nas capturas).
  await js(`document.querySelector('.model-chip').click()`)
  await until(`!!document.querySelector('.model-menu')`)
  await shot('02-menu-claro')
  await shot('03-menu-escuro', 'dark')
  await js(`document.querySelector('.model-more').click()`)
  await wait(300)
  await shot('04-outros-modelos', 'dark')

  // Escolhe o Sonnet.
  await js(`[...document.querySelectorAll('.model-item')].find((b) => b.textContent.includes('Sonnet 5.5')).click()`)
  await until(`document.querySelector('.model-chip').textContent.includes('Sonnet')`)
  await wait(500)
  check((await findConv(conv.id))?.modelo === 'sonnet', 'o motor guardou o Sonnet na conversa')
  await shot('05-sonnet-escolhido')

  // Volta para o padrão.
  await api('PATCH', `/conversas/${conv.id}`, { modelo: '' })
  check(!(await findConv(conv.id))?.modelo, 'voltar ao padrão limpa a escolha')

  const bad = await fetch(`${url}/conversas/${conv.id}`, {
    method: 'PATCH',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ modelo: 'gpt-5' })
  })
  check(bad.status === 400, 'modelo desconhecido é recusado')

  nativeTheme.themeSource = 'system'
  app.exit(0)
}
