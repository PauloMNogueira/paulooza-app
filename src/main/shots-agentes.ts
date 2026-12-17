// Capturas dos agentes automáticos, com o motor e o Claude Code de verdade (duas execuções curtas com o Haiku).
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=agentes PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_SHOTS_PESSOAL_DIR=<CLAUDE_CONFIG_DIR já logado para a conta do Pessoal>
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Auto = { ativo: boolean; execucoes: number; memoria?: string; proximo?: string; agendaTexto: string }
type Conv = { id: string; title: string; status: string; automatico?: Auto }
type Proj = { id: string; name: string; agentes?: boolean; conversations: Conv[] }
type Prof = { id: string; projects: Proj[] }
type Msg = { id: string; role: string; text: string; execucao?: { estado: string; resumo?: string } }

export async function takeAgentesScreenshots(win: BrowserWindow, outDir: string): Promise<void> {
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
  const until = async (what: string, cond: () => Promise<boolean>, timeout = 180_000): Promise<void> => {
    const start = Date.now()
    while (!(await cond())) {
      if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando: ${what}`)
      await wait(500)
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
  const agentesProj = async (): Promise<Proj> => (await api<Prof[]>('GET', '/perfis')).find((p) => p.id === 'pessoal')!.projects.find((p) => p.agentes)!
  const findConv = async (id: string): Promise<Conv> => (await agentesProj()).conversations.find((c) => c.id === id)!
  const msgs = (id: string): Promise<Msg[]> => api<Msg[]>('GET', `/conversas/${id}/mensagens`)
  const lastRun = async (id: string): Promise<Msg | undefined> => [...(await msgs(id))].reverse().find((m) => m.execucao)

  const pessoalDir = process.env.PAULOOZA_SHOTS_PESSOAL_DIR
  if (pessoalDir) await api('PATCH', '/perfis/pessoal', { accountMode: 'pasta', configDir: pessoalDir })

  // 1. Lateral com "Agentes" vazio no topo, e o formulário de novo agente.
  check(!!(await agentesProj()), 'o perfil tem o projeto fixo "Agentes"')
  await select({ kind: 'inicio' })
  await wait(600)
  await js(`document.querySelector('[aria-label="Novo agente"]').click()`)
  await wait(500)
  // Preenche como se fosse digitado (o React só vê o evento "input").
  await js(`(() => {
    const set = (el, v) => { const p = Object.getPrototypeOf(el); Object.getOwnPropertyDescriptor(p, 'value').set.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })) }
    const f = document.querySelector('.agente-form')
    set(f.querySelector('input.input'), 'Meus cards no Jira')
    set(f.querySelector('textarea'), 'Veja os cards do Jira atribuídos a mim. Se algum mudou de status ou ganhou comentário novo desde a última vez, me avise com a chave e o que mudou.')
  })()`)
  await wait(400)
  await shot('01-novo-agente')
  await js(`document.querySelector('.modal-foot .btn:not(.btn-primary):not(.btn-quiet)').click()`)

  // 2. Agente de teste (Haiku), execução sem novidade.
  const conv = await api<Conv>('POST', '/perfis/pessoal/agentes', {
    nome: 'Hora certa',
    instrucoes: 'Teste do Paulooza: responda apenas com a hora atual (HH:MM), numa linha. Não chame avisar_paulo.',
    agenda: { aCadaMin: 30, diasUteis: true },
    modelo: 'haiku'
  })
  check(!!conv.automatico && conv.automatico.ativo, `agente criado (${conv.automatico?.agendaTexto}, próxima ${conv.automatico?.proximo})`)
  await select({ kind: 'conversa', id: conv.id })
  await wait(800)
  await shot('02-agente-pronto')

  await api('POST', `/agentes/${conv.id}/rodar`)
  await until('a execução sem novidade terminar', async () => (await lastRun(conv.id))?.execucao?.estado !== 'rodando')
  const r1 = await lastRun(conv.id)
  check(r1?.execucao?.estado === 'sem-novidade', `execução sem novidade (${r1?.execucao?.estado}: ${r1?.execucao?.resumo})`)
  check((await findConv(conv.id)).status === 'parado', 'sem novidade: o agente fica parado (não espera o Paulo)')

  // 3. Execução com novidade e memória.
  await api('PATCH', `/agentes/${conv.id}`, {
    instrucoes:
      'Teste do Paulooza: chame avisar_paulo com o resumo "Teste de novidade: o agente avisou." e depois guardar_memoria_agente com o texto "testado uma vez". Responda numa linha.'
  })
  await api('POST', `/agentes/${conv.id}/rodar`)
  await until('a execução com novidade terminar', async () => (await lastRun(conv.id))?.execucao?.estado !== 'rodando')
  const r2 = await lastRun(conv.id)
  check(r2?.execucao?.estado === 'novidade', `execução com novidade (${r2?.execucao?.resumo})`)
  const c2 = await findConv(conv.id)
  check(c2.status === 'esperando', 'com novidade: o agente espera o Paulo')
  check(c2.automatico?.memoria === 'testado uma vez', `memória guardada (${c2.automatico?.memoria})`)
  check(c2.automatico?.execucoes === 2, 'duas execuções contadas')
  await wait(800)
  await shot('03-novidade-claro')
  await shot('04-novidade-escuro', 'dark')

  // 4. Abrir a execução recolhida.
  await js(`document.querySelector('.execucao-sem-novidade').click()`)
  await wait(400)
  await shot('05-execucao-aberta')

  // 5. Pausar: some o "próxima", aparece "pausado" na lateral.
  await api('PATCH', `/agentes/${conv.id}`, { ativo: false })
  await wait(800)
  check((await findConv(conv.id)).automatico?.ativo === false, 'agente pausado')
  await shot('06-pausado')

  // 6. Editar e horário de silêncio no perfil.
  await js(`document.querySelector('[aria-label="Editar o agente"]').click()`)
  await wait(600)
  await shot('07-editar')
  await js(`document.querySelector('.modal-foot .btn:not(.btn-primary):not(.btn-quiet)').click()`)
  await api('PATCH', '/perfis/pessoal', { silencio: { inicio: '19:00', fim: '08:00', fimDeSemana: true } })
  await select({ kind: 'perfil' })
  await wait(800)
  await js(`document.querySelector('.silencio-row')?.scrollIntoView()`)
  await wait(300)
  await shot('08-silencio')

  nativeTheme.themeSource = 'system'
  app.exit(0)
}
