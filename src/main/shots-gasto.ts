// Capturas do Gasto de tokens (SPEC seção 17b), com o motor de verdade e registros de exemplo
// (não manda mensagem: não gasta cota).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=gasto PAULOOZA_DATA_DIR=<dados novos>
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

const uso = (input: number, output: number, cacheRead: number, custo: number) => ({ input, output, cacheRead, cacheWrite: Math.round(input / 3), custo })

export async function takeGastoScreenshots(win: BrowserWindow, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  win.setFocusable(false)
  win.setIgnoreMouseEvents(true)
  win.showInactive()
  await wait(1200)
  const { url, token } = await engineInfo()
  const api = async <T>(path: string): Promise<T> => {
    const res = await fetch(`${url}${path}`, { headers: { authorization: `Bearer ${token}` } })
    if (!res.ok) throw new Error(`GET ${path}: ${res.status} ${await res.text()}`)
    return (await res.json()) as T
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

  // Registros de exemplo no arquivo do mês (o motor lê a cada pedido).
  const dir = join(process.env.PAULOOZA_DATA_DIR!, 'gasto')
  mkdirSync(dir, { recursive: true })
  const agora = Date.now()
  const d = new Date(agora)
  const arquivo = join(dir, `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}.jsonl`)
  const regs = [
    { titulo: 'Economia de tokens', tipo: 'conversa', conv: 'c1', modelos: { 'claude-opus-5-5': uso(42_000, 18_000, 2_400_000, 6.1) } },
    { titulo: 'Painel arrastável', tipo: 'worker', conv: 'w1', modelos: { 'claude-opus-5-5': uso(30_000, 22_000, 1_600_000, 4.3) } },
    { titulo: 'Cards em code review', tipo: 'agente', conv: 'a1', modelos: { 'claude-sonnet-5-5': uso(55_000, 4_000, 900_000, 1.2) } },
    { titulo: 'Cards em code review', tipo: 'agente', conv: 'a1', modelos: { 'claude-sonnet-5-5': uso(54_000, 3_500, 880_000, 1.1) } },
    { titulo: 'Economia de tokens', tipo: 'memoria', conv: 'c1', modelos: { 'claude-opus-5-5': uso(5_000, 900, 300_000, 0.6) } },
    { tipo: 'triagem', modelos: { 'claude-haiku-5-5': uso(3_000, 200, 0, 0.004) } },
    { tipo: 'triagem', modelos: { 'claude-haiku-5-5': uso(2_800, 180, 0, 0.004) } }
  ]
  regs.forEach((r, i) =>
    appendFileSync(
      arquivo,
      `${JSON.stringify({ at: agora - i * 60_000, profileId: 'pessoal', conversationId: r.conv, titulo: r.titulo, tipo: r.tipo, modelos: r.modelos })}\n`
    )
  )
  // Um registro de outro perfil e um velho: não podem aparecer.
  appendFileSync(arquivo, `${JSON.stringify({ at: agora, profileId: 'trabalho', tipo: 'conversa', modelos: { opus: uso(1, 1, 0, 99) } })}\n`)

  const r = await api<{ vezes: number; total: { custo: number }; porTipo: { tipo: string }[] }>('/perfis/pessoal/gasto?dias=7')
  check(r.vezes === regs.length, `o motor resume só o perfil (${r.vezes} respostas)`)
  check(Math.abs(r.total.custo - 13.308) < 0.001, `custo total ${r.total.custo.toFixed(3)}`)
  check(r.porTipo[0].tipo === 'conversa', 'o tipo que mais gasta vem primeiro')

  await js(`window.__paulooza.select(${JSON.stringify({ profile: 'pessoal', selection: { kind: 'perfil' } })})`)
  await until(`!!document.querySelector('.gasto-total')`)
  await js(`document.querySelector('.gasto').scrollIntoView({ block: 'start' })`)
  await shot('01-gasto-claro')
  await shot('02-gasto-escuro', 'dark')

  nativeTheme.themeSource = 'system'
  app.exit(0)
}
