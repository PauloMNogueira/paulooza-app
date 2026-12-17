// Capturas da etapa 10 (Painel do Jira) com o motor de verdade e o Jira de mentira
// (PAULOOZA_JIRA_FAKE=1: cards inventados, nada vai ao Jira real nem ao Claude).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa10 PAULOOZA_DATA_DIR=<dados novos> PAULOOZA_JIRA_FAKE=1
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export async function takeEtapa10Screenshots(win: BrowserWindow, outDir: string): Promise<void> {
  if (process.env.PAULOOZA_JIRA_FAKE !== '1') throw new Error('As capturas da etapa 10 usam o Jira de mentira: PAULOOZA_JIRA_FAKE=1')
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
    await wait(600)
    win.webContents.invalidate()
    await wait(200)
    await win.webContents.capturePage()
    await wait(150)
    writeFileSync(join(outDir, `${name}.png`), (await win.webContents.capturePage()).toPNG())
    console.log('screenshot', name)
  }
  const select = (selection: unknown): Promise<unknown> =>
    js(`window.__paulooza.select(${JSON.stringify({ profile: 'trabalho', selection })})`)
  const click = (selector: string): Promise<unknown> => js(`document.querySelector(${JSON.stringify(selector)}).click()`)

  // Nenhuma conversa roda aqui: a conta do Claude do Trabalho fica sem conectar (nada pessoal na captura).
  for (const name of ['Retry PIX no estacionamento', 'Login Salesforce no app']) await api('POST', '/perfis/trabalho/projetos', { name })

  // 1. Perfil Trabalho sem o Jira: "Conectar Jira".
  await select({ kind: 'perfil' })
  await until(`[...document.querySelectorAll('.jira-connect .btn')].some((b) => b.textContent.includes('Conectar Jira'))`)
  await shot('conectar-jira')
  await select({ kind: 'jira' })
  await until(`!!document.querySelector('.jira-off')`)
  await shot('jira-nao-conectado')

  // 2. Conectado (o Jira de mentira não abre navegador): site e usuário na tela do perfil.
  await api('POST', '/jira/conectar')
  await select({ kind: 'perfil' })
  await until(`!!document.querySelector('.jira-connect.is-on')`)
  await js(`document.querySelector('.jira-connect').scrollIntoView({ block: 'center' })`)
  await shot('jira-conectado')

  // 3. O Painel do Jira.
  await select({ kind: 'jira' })
  await until(`document.querySelectorAll('.jira-card').length >= 11`)
  await shot('painel-jira')
  await shot('painel-jira-escuro', 'dark')
  nativeTheme.themeSource = 'light'

  // 3b. Navegação lateral, testada de verdade com eventos no quadro.
  const left = (): Promise<number> => js<number>(`document.querySelector('.board-scroll').scrollLeft`)
  const key = (type: string, target = 'window'): Promise<unknown> =>
    js(`${target}.dispatchEvent(new KeyboardEvent(${JSON.stringify(type)}, { key: ' ', code: 'Space', bubbles: true, cancelable: true }))`)
  const wheel = (init: Record<string, unknown>): Promise<unknown> =>
    js(`document.querySelector('.board-scroll').dispatchEvent(new WheelEvent('wheel', Object.assign({ bubbles: true, cancelable: true }, ${JSON.stringify(init)})))`)
  const check = (ok: boolean, what: string): void => {
    console.log(ok ? 'ok   ' : 'FALHOU', what)
    if (!ok) throw new Error(what)
  }
  check(await js<boolean>(`(() => { const b = document.querySelector('.board-scroll'); return b.scrollWidth > b.clientWidth })()`), 'o quadro tem mais colunas que a tela')
  check(await js<boolean>(`!!document.querySelector('.board-hint')`), 'dica "espaço + rolar para navegar" na primeira vez')
  await wheel({ deltaY: 200 })
  check((await left()) === 0, 'roda sozinha não rola para os lados')
  await key('keydown')
  check(await js<boolean>(`document.querySelector('.board-scroll').classList.contains('pan-ready')`), 'espaço apertado: cursor de mãozinha')
  await wheel({ deltaY: 300 })
  check((await left()) >= 290, `espaço + roda rola para os lados (${await left()})`)
  await key('keyup')
  await wheel({ deltaY: 200, shiftKey: true })
  check((await left()) >= 480, `shift + roda rola para os lados (${await left()})`)
  check(!(await js<boolean>(`!!document.querySelector('.board-hint')`)), 'a dica some depois do primeiro uso')
  // espaço + arrastar
  const before = await left()
  await key('keydown')
  await js(`(() => {
    const b = document.querySelector('.board-scroll'), r = b.getBoundingClientRect()
    const at = (type, x) => b.querySelector('.jira-card').dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: x, clientY: r.top + 120, isPrimary: true }))
    at('pointerdown', r.left + 400); b.dispatchEvent(new PointerEvent('pointermove', { pointerId: 7, clientX: r.left + 250, clientY: r.top + 120 })); b.dispatchEvent(new PointerEvent('pointerup', { pointerId: 7, clientX: r.left + 250, clientY: r.top + 120 }))
  })()`)
  await key('keyup')
  check((await left()) - before >= 140, `espaço + arrastar move o quadro (${before} -> ${await left()})`)
  // fim do quadro: a última coluna aparece inteira
  await js(`(() => { const b = document.querySelector('.board-scroll'); b.scrollLeft = b.scrollWidth })()`)
  await wait(200)
  check(
    await js<boolean>(`(() => { const b = document.querySelector('.board-scroll').getBoundingClientRect(); const cols = document.querySelectorAll('.jira-col'); const c = cols[cols.length - 1].getBoundingClientRect(); return c.right <= b.right - 12 })()`),
    'última coluna inteira, com respiro no fim'
  )
  check(
    await js<boolean>(`(() => { const b = document.querySelector('.board-scroll').getBoundingClientRect(); return Math.abs(b.bottom - document.querySelector('.painel').getBoundingClientRect().bottom) < 2 })()`),
    'o quadro vai até o rodapé da área (barra de rolagem colada embaixo)'
  )
  await shot('painel-jira-fim')
  await js(`document.querySelector('.board-scroll').scrollLeft = 0`)

  // 4. Mover NE-1019 (Code Review) para Pronto: o Jira pede campos; formulário curto com confirmação.
  await js(`[...document.querySelectorAll('.jira-card')].find((c) => c.textContent.includes('NE-1019')).querySelector('.jc-more').click()`)
  await until(`!!document.querySelector('.menu')`)
  await click('.menu .menu-item')
  await until(`document.querySelectorAll('.jt-option').length >= 2`)
  await js(`[...document.querySelectorAll('.jt-option')].find((o) => o.textContent.includes('Pronto')).querySelector('input').click()`)
  await until(`!!document.querySelector('.jt-fields select')`)
  await js(`(() => {
    const s = document.querySelector('.jt-fields select')
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set
    set.call(s, '10000'); s.dispatchEvent(new Event('change', { bubbles: true }))
  })()`)
  // espaço digitado num campo do formulário é texto, não navegação
  check(
    await js<boolean>(`(() => { const i = document.querySelector('.jt-fields input'); i.focus(); const ok = i.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true })); return ok && !document.querySelector('.board-scroll').classList.contains('pan-ready') })()`),
    'espaço num campo de texto não é engolido nem liga a mãozinha'
  )
  await js(`document.activeElement.blur()`)
  await shot('transicao-formulario')
  await shot('transicao-formulario-escuro', 'dark')
  nativeTheme.themeSource = 'light'
  // Sem o link da PR: o app cobra antes de mandar ao Jira.
  await click('.jira-transition button[type=submit]')
  await until(`!!document.querySelector('.jira-transition .form-error')`)
  await shot('transicao-faltando-campo')
  app.exit(0)
}
