// Capturas do terminal do painel da direita, com o motor de verdade (sem Claude: não gasta cota).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=terminal PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_SHOTS_PASTA=<pasta git para o projeto de exemplo> (padrão: este repositório)
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import WebSocket from 'ws'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Conv = { id: string; title: string }
type Proj = { id: string; name: string; conversations: Conv[] }

export async function takeTerminalScreenshots(win: BrowserWindow, outDir: string): Promise<void> {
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
  const until = async (code: string, timeout = 20_000): Promise<void> => {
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
  const screenText = (): Promise<string> => js<string>(`document.querySelector('.terminal-xterm .xterm-rows')?.textContent ?? ''`)
  // Digita no mesmo shell que a tela mostra (outra ligação ao terminal da conversa).
  const type = (convId: string, text: string): Promise<void> =>
    new Promise((ok, fail) => {
      const ws = new WebSocket(`${url.replace(/^http/, 'ws')}/terminal?token=${token}&conversa=${convId}`)
      ws.on('open', () => {
        ws.send(JSON.stringify({ t: 'in', d: text }))
        setTimeout(() => {
          ws.close()
          ok()
        }, 300)
      })
      ws.on('error', fail)
    })

  const pasta = resolve(process.env.PAULOOZA_SHOTS_PASTA || app.getAppPath())
  const proj = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Paulooza' })
  await api('PATCH', `/projetos/${proj.id}`, { pastas: [pasta] })
  const conv = await api<Conv>('POST', `/projetos/${proj.id}/conversas`)
  await api('PATCH', `/conversas/${conv.id}`, { title: 'Terminal no painel' })
  const outra = await api<Conv>('POST', `/projetos/${proj.id}/conversas`)
  await api('PATCH', `/conversas/${outra.id}`, { title: 'Microfone (etapa 12)' })

  // 1. Painel aberto numa conversa: shell na pasta do projeto.
  await select({ kind: 'conversa', id: conv.id })
  await wait(500)
  win.webContents.send('ui:toggle-terminal')
  await until(`!!document.querySelector('.terminal-xterm .xterm-rows')`)
  await wait(1500) // o shell de login carrega o perfil
  await type(conv.id, 'clear; git status -sb | head -5; ls\r')
  await until(`(document.querySelector('.terminal-xterm .xterm-rows')?.textContent ?? '').includes('SPEC.md')`)
  check((await screenText()).includes('SPEC.md'), 'terminal abre na pasta do projeto')
  await shot('01-terminal-claro')
  await shot('02-terminal-escuro', 'dark')

  // 2. Outra conversa: outro shell; voltar mostra o primeiro com o que tinha.
  await select({ kind: 'conversa', id: outra.id })
  await until(`(document.querySelector('.terminal-xterm .xterm-rows')?.textContent ?? '').length > 0 && !(document.querySelector('.terminal-xterm .xterm-rows')?.textContent ?? '').includes('SPEC.md')`)
  check(true, 'outra conversa tem o próprio terminal')
  await select({ kind: 'conversa', id: conv.id })
  await until(`(document.querySelector('.terminal-xterm .xterm-rows')?.textContent ?? '').includes('SPEC.md')`)
  check(true, 'voltar para a conversa mostra o terminal dela com o que tinha')

  // 3. Shell que sai: aviso discreto.
  await select({ kind: 'conversa', id: outra.id })
  await wait(800)
  await type(outra.id, 'exit\r')
  await until(`(document.querySelector('.terminal-xterm .xterm-rows')?.textContent ?? '').includes('Enter abre outro')`)
  await shot('03-shell-terminou', 'dark')

  // 4. Sem conversa aberta: explica.
  await select({ kind: 'painel', projectId: proj.id })
  await until(`!!document.querySelector('.terminal-empty')`)
  await shot('04-sem-conversa')

  nativeTheme.themeSource = 'system'
  app.exit(0)
}
