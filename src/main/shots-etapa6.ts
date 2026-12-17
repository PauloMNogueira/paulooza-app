// Capturas da etapa 6 com o motor e o Claude Code de verdade: limite de uso por projeto.
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa6 PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_SHOTS_PESSOAL_DIR=<CLAUDE_CONFIG_DIR já logado para a conta do Pessoal>
// O limite é posto logo abaixo do uso atual da conta, para a pausa acontecer de verdade.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Conv = { id: string; title: string; status: string; voltaAs?: string; pausa?: { motivo: string }; guardadas?: number }
type Proj = { id: string; name: string; conversations: Conv[] }
type Prof = { id: string; account: { conectada: boolean | null }; projects: Proj[] }
type Msg = { role: string; streaming?: boolean; text: string }
type Usage = { disponivel: boolean; semana?: { pct: number }; cincoHoras?: { pct: number } }

export async function takeEtapa6Screenshots(win: BrowserWindow, outDir: string): Promise<void> {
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

  const usage = await api<Usage>('GET', '/perfis/pessoal/uso?novo=1')
  check(usage.disponivel && !!usage.semana, `uso da conta lido (semana ${usage.semana?.pct}%, 5h ${usage.cincoHoras?.pct}%)`)
  const limite = Math.max(1, Math.floor(usage.semana!.pct) - 5)

  // 1. Configurações do projeto: limite da semana logo abaixo do uso atual.
  const proj = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Ideias de viagem' })
  const outro = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Copiloto de Reunião' })
  await api('POST', `/projetos/${outro.id}/conversas`)
  await js(`window.__paulooza.select({ profile: 'pessoal' })`)
  await until(`!!document.querySelector('[title="Configurações de Ideias de viagem"]')`)
  await js(`document.querySelector('[title="Configurações de Ideias de viagem"]').click()`)
  await until(`!!document.querySelector('.usage-line')`, 60_000)
  await js(`(() => {
    const input = document.querySelector('input[aria-label="Limite da semana (%)"]')
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    set.call(input, ${JSON.stringify(String(limite))})
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.querySelector('.usage-now').scrollIntoView({ block: 'end' })
  })()`)
  await wait(300)
  await shot('limite-configuracoes')
  await shot('limite-configuracoes-escuro', 'dark')
  await js(`document.querySelector('.modal .btn-primary').click()`)
  await until(`!document.querySelector('.modal')`)
  const saved = (await profiles()).flatMap((p) => p.projects).find((p) => p.id === proj.id) as Proj & { limite?: { semana?: number } }
  check(saved.limite?.semana === limite, `limite salvo (${limite}% da semana)`)

  // 2. Mensagem com a conta acima do limite: pausa antes de mandar, e a segunda fica guardada.
  const c = await api<Conv>('POST', `/projetos/${proj.id}/conversas`)
  await api('PATCH', `/conversas/${c.id}`, { title: 'Roteiro de 3 dias em Lisboa' })
  await api('POST', `/conversas/${c.id}/mensagens`, { text: 'Me sugere um roteiro de 3 dias em Lisboa, em 3 linhas curtas.', attachmentIds: [] })
  await api('POST', `/conversas/${c.id}/mensagens`, { text: 'Inclui um lugar para comer pastel de nata.', attachmentIds: [] })
  const paused = await findConv(c.id)
  check(paused.status === 'pausado' && !!paused.voltaAs && paused.guardadas === 2, `pausada, volta ${paused.voltaAs}, 2 guardadas`)
  await select({ kind: 'conversa', id: c.id })
  await until(`!!document.querySelector('.pause-bar')`)
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('pausada')
  await shot('pausada-escuro', 'dark')

  // 3. Continuar mesmo assim: as guardadas vão para o Claude.
  await js(`document.querySelector('.pause-bar .btn').click()`)
  await until(`!document.querySelector('.pause-bar')`, 20_000)
  const start = Date.now()
  for (;;) {
    const conv = await findConv(c.id)
    const msgs = await api<Msg[]>('GET', `/conversas/${c.id}/mensagens`)
    const last = msgs[msgs.length - 1]
    if (conv.status !== 'trabalhando' && last?.role === 'claude' && !last.streaming && /nata/i.test(msgs.filter((m) => m.role === 'claude').map((m) => m.text).join(' '))) break
    if (Date.now() - start > 180_000) throw new Error('tempo esgotado esperando a resposta')
    await wait(500)
  }
  await wait(900)
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('continuou-mesmo-assim')
  check((await findConv(c.id)).status !== 'pausado', 'continuou mesmo assim e respondeu as guardadas')
  app.exit(0)
}
