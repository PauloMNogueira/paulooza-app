// Capturas da etapa 7 com o motor e o Claude Code de verdade: lembretes e ferramentas do app.
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa7 PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_SHOTS_PESSOAL_DIR=<CLAUDE_CONFIG_DIR já logado para a conta do Pessoal>
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Conv = { id: string; title: string; status: string; lembretes?: { id: string; quando: string; pedido: string }[] }
type Proj = { id: string; name: string; conversations: Conv[] }
type Prof = { id: string; account: { conectada: boolean | null }; projects: Proj[] }
type Msg = { role: string; streaming?: boolean; text: string }

export async function takeEtapa7Screenshots(win: BrowserWindow, outDir: string): Promise<void> {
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

  // 1. Lembretes pedidos falando: um daqui a 1 minuto e um que repete.
  const casa = await api<Proj>('POST', '/perfis/pessoal/projetos', { name: 'Casa' })
  const c = await api<Conv>('POST', `/projetos/${casa.id}/conversas`)
  await api('PATCH', `/conversas/${c.id}`, { title: 'Rotina da casa' })
  await say(c.id, 'Me lembra daqui a 1 minuto de me dar uma dica rápida para economizar água. Só crie o lembrete e confirme em uma frase.')
  await say(c.id, 'E a cada 2 horas até as 22h me pergunta se já reguei as plantas da varanda. Só crie e confirme em uma frase.')
  const withReminders = await findConv(c.id)
  check(withReminders.lembretes?.length === 2, `2 lembretes: ${withReminders.lembretes?.map((r) => r.quando).join(' | ')}`)
  await select({ kind: 'conversa', id: c.id })
  await until(`document.querySelectorAll('.reminder-item').length === 2`)
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('lembretes-criados')
  await shot('lembretes-criados-escuro', 'dark')

  // 2. Na hora, a conversa acorda e o Claude faz o pedido.
  const n = (await api<Msg[]>('GET', `/conversas/${c.id}/mensagens`)).length
  const start = Date.now()
  for (;;) {
    const msgs = await api<(Msg & { lembrete?: boolean })[]>('GET', `/conversas/${c.id}/mensagens`)
    const i = msgs.findIndex((m) => m.lembrete)
    if (i >= 0 && msgs.slice(i).some((m) => m.role === 'claude' && !m.streaming) && (await findConv(c.id)).status !== 'trabalhando') break
    if (Date.now() - start > 180_000) throw new Error('o lembrete não tocou')
    await wait(1000)
  }
  check((await api<Msg[]>('GET', `/conversas/${c.id}/mensagens`)).length > n, 'lembrete tocou e o Claude respondeu')
  await wait(900)
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('lembrete-tocou')

  // 3. Renomear e anotar na memória, falando.
  await say(c.id, 'Renomeia esta conversa para "Água e plantas" e anota na memória do projeto: a varanda precisa de rega a cada 2 horas no verão.')
  check((await findConv(c.id)).title === 'Água e plantas', 'renomeou falando')
  await js(`document.querySelector('.messages').scrollTop = 1e9`)
  await shot('renomear-e-memoria')
  app.exit(0)
}
