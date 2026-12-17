// Capturas e conferência da etapa 11 (tela Claude) com o motor de verdade, numa pasta de dados nova.
//   PAULOOZA_SHOTS=<pasta> PAULOOZA_SHOTS_SET=etapa11 PAULOOZA_DATA_DIR=<dados novos>
//   PAULOOZA_TIME_REMOTE=<repositório bare local>  PAULOOZA_TIME_PUSH=0   (nunca envia ao time de verdade)
// Fase 2 (opcional, gasta cota): PAULOOZA_SHOTS_TRABALHO_DIR=<CLAUDE_CONFIG_DIR já logado do Trabalho>
//   importa só o agente Steve para essa pasta, pede um worker com ele numa conversa curta e, no fim,
//   manda o Steve importado para a lixeira de teste (a pasta volta como estava).
// O ~/.claude do Mac só é lido.
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dataDir, engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Item = { id: string; name: string; origem: string; origemLabel: string }
type Config = { skills: Item[]; agentes: Item[]; mcps: Item[]; plugins: { id: string }[]; lixeira: number; time?: { pendente?: unknown } }
type Conv = { id: string; title: string; status: string; workers?: { id: string; title: string; status: string; agent: string }[] }
type Prof = { id: string; account: { conectada: boolean | null }; projects: { id: string; name: string; conversations: Conv[] }[] }
type Msg = { role: string; streaming?: boolean; text: string; detail?: string; permission?: { requestId: string; state: string } }

export async function takeEtapa11Screenshots(win: BrowserWindow, outDir: string): Promise<void> {
  if (process.env.PAULOOZA_TIME_PUSH !== '0') throw new Error('As capturas da etapa 11 rodam com PAULOOZA_TIME_PUSH=0 (nada vai ao repositório do time).')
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
  const until = async (code: string, timeout = 60_000): Promise<void> => {
    const start = Date.now()
    while (!(await js<boolean>(code))) {
      if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando: ${code}`)
      await wait(250)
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
  const select = (selection: unknown, profile = 'trabalho'): Promise<unknown> => js(`window.__paulooza.select(${JSON.stringify({ profile, selection })})`)
  const view = (call: string): Promise<unknown> => js(`window.__claudeView.${call}`)
  const click = (selector: string, text: string): Promise<unknown> =>
    js(`[...document.querySelectorAll(${JSON.stringify(selector)})].find((b) => b.textContent.includes(${JSON.stringify(text)})).click()`)
  const config = (p = 'trabalho'): Promise<Config> => api<Config>('GET', `/perfis/${p}/claude`)

  // Pasta-raiz de teste com um repositório "loja" que tem o .claude/ dele (origem Projeto).
  const root = join(dataDir(), 'trabalho')
  const loja = join(root, 'loja')
  if (!existsSync(loja)) {
    mkdirSync(join(loja, '.claude', 'agents'), { recursive: true })
    mkdirSync(join(loja, '.claude', 'skills', 'debug-pix'), { recursive: true })
    writeFileSync(join(loja, 'README.md'), '# loja (teste)\n')
    writeFileSync(
      join(loja, '.claude', 'agents', 'revisor-loja.md'),
      '---\nname: revisor-loja\ndescription: "Revisa mudanças no fluxo de pagamento do loja antes do PR"\ntools: Read, Grep, Glob\n---\nVocê revisa o loja.\n'
    )
    writeFileSync(
      join(loja, '.claude', 'skills', 'debug-pix', 'SKILL.md'),
      '---\nname: debug-pix\ndescription: "Passo a passo para investigar PIX rotativo travado em processing"\n---\nOlhe os logs da Lambda.\n'
    )
    writeFileSync(join(loja, '.mcp.json'), JSON.stringify({ mcpServers: { 'banco-dev': { type: 'stdio', command: 'npx', args: ['-y', 'postgres-mcp'] } } }, null, 2))
    execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: loja })
    execFileSync('git', ['add', '-A'], { cwd: loja })
    execFileSync('git', ['-c', 'user.name=teste', '-c', 'user.email=teste@exemplo', 'commit', '-qm', 'inicial'], { cwd: loja })
  }
  await api('PATCH', '/perfis/trabalho', { roots: [root] })
  const proj = await api<{ id: string }>('POST', '/perfis/trabalho/projetos', { name: 'Retry PIX no estacionamento' })
  await api('PATCH', `/projetos/${proj.id}`, { pastas: [loja] })

  // 1. A tela Claude de um perfil novo: só o que vem do projeto.
  await select({ kind: 'claude' })
  await until(`!!document.querySelector('.claude-tabs')`)
  await until(`!document.body.textContent.includes('Lendo…')`)
  await shot('claude-perfil-novo')
  // Versão (tag git) no canto inferior direito.
  check(await js<boolean>(`document.querySelector('.app-version').textContent === ${JSON.stringify(__PAULOOZA_VERSION__)}`), `versão no canto: ${__PAULOOZA_VERSION__}`)
  {
    const [w, h] = win.getContentSize()
    writeFileSync(join(outDir, 'versao-no-canto.png'), (await win.webContents.capturePage({ x: w - 420, y: h - 120, width: 420, height: 120 })).toPNG())
    console.log('screenshot versao-no-canto')
  }

  // 2. Importar do Claude Code deste Mac.
  await view(`open({ kind: 'importar' })`)
  await until(`document.querySelectorAll('.claude-mac-item').length > 5`, 120_000)
  await shot('importar-do-mac')
  const mac = await api<{ id: string; kind: string; name: string; estado: string }[]>('GET', '/perfis/trabalho/claude/mac')
  check(mac.some((i) => i.id === 'mac|agente|steve.md') && mac.some((i) => i.id === 'mac|agente|bill.md'), 'o Mac oferece os agentes Steve e Bill')
  check(mac.some((i) => i.name === 'jira-card') && mac.some((i) => i.name === 'revisar-pr'), 'e as skills jira-card e revisar-pr')
  check(mac.some((i) => i.kind === 'plugin' && i.name.startsWith('time-')), 'e os plugins time-*')
  // Traz tudo pela tela (botão "Trazer tudo").
  await click('.modal .btn-primary', 'Trazer tudo')
  await until(`!!document.querySelector('.claude-ok')`, 600_000)
  await shot('importar-resultado')
  await click('.modal .btn-primary', 'Pronto')

  const c = await config()
  check(c.agentes.some((a) => a.name === 'steve' && a.origem === 'perfil'), 'Steve agora é do Perfil')
  check(c.skills.some((s) => s.name === 'jira-card' && s.origem === 'perfil'), 'jira-card agora é do Perfil')
  check(c.agentes.some((a) => a.name === 'revisor-loja' && a.origemLabel === 'Projeto · loja'), 'revisor-loja vem do Projeto')
  check(c.plugins.some((p) => p.id.startsWith('time-jira@')), 'plugin time-jira instalado no perfil')

  // 3. As abas, com a origem de cada item.
  await view(`tab('agentes')`)
  await until(`document.querySelectorAll('.claude-item').length > 5`)
  await shot('aba-agentes')
  await shot('aba-agentes-escuro', 'dark')
  nativeTheme.themeSource = 'light'
  await view(`tab('skills')`)
  await wait(300)
  await shot('aba-skills')
  await view(`filtro('plugin')`)
  await wait(300)
  await shot('origem-plugin')
  await view(`filtro('projeto')`)
  await wait(300)
  await shot('origem-projeto')
  await view(`filtro('todas')`)
  await view(`tab('mcps')`)
  await wait(300)
  await shot('aba-mcps')
  await view(`tab('instrucoes')`)
  await wait(300)
  await shot('aba-instrucoes')
  await view(`tab('agentes')`)

  // 4. Adicionar: formulário com o destino (Perfil, Projeto, Time) e "Criar com o Claude".
  await view(`open({ kind: 'form', tipo: 'skill' })`)
  await until(`!!document.querySelector('.modal .radio-list')`)
  await click('.modal .radio', 'Time')
  await shot('adicionar-destino')
  await click('.modal .btn', 'Cancelar')
  await view(`open({ kind: 'claude', tipo: 'agente' })`)
  await until(`!!document.querySelector('.modal textarea')`)
  await shot('criar-com-o-claude')
  await click('.modal .btn', 'Cancelar')

  // 5. Destino Time: commit preparado na cópia local, diff na tela, push só com confirmação (desligado aqui).
  const r = await api<{ time?: { branch: string; arquivos: string[] } }>('POST', '/perfis/trabalho/claude/itens', {
    kind: 'skill',
    nome: 'cobrar-ci-vermelho',
    descricao: 'Quando uma PR do time estiver com o CI vermelho há mais de um dia: lembra o autor no Discord com o link do job',
    corpo: '# Cobrar CI vermelho\n\n1. Liste as PRs abertas do time com checks falhando.\n2. Para cada uma, monte uma mensagem curta com o link do job.\n3. Mostre o texto antes de enviar.',
    destino: { tipo: 'time' }
  })
  check(!!r.time && r.time.arquivos.includes('skills/cobrar-ci-vermelho/SKILL.md') && r.time.arquivos.includes('catalog.json'), 'envio preparado com a skill e o catalog.json')
  await view(`open({ kind: 'time', draft: ${JSON.stringify(r.time)} })`)
  await until(`!!document.querySelector('.claude-diff .d-add')`)
  await shot('time-diff')
  await click('.modal .claude-confirm', 'Vi o diff')
  await wait(200)
  await shot('time-confirmar')
  let recusou = false
  try {
    await api('POST', '/perfis/trabalho/claude/time/enviar', { branch: r.time!.branch })
  } catch {
    recusou = true
  }
  check(recusou, 'sem a confirmação da tela, o motor não envia')
  await click('.modal .btn', 'Deixar preparado')
  await until(`!!document.querySelector('.claude-time-banner')`)
  await shot('time-preparado')
  await api('POST', '/perfis/trabalho/claude/time/descartar')

  // 6. Excluir vai para a lixeira; restaurar devolve.
  const max = (await config()).agentes.find((a) => a.name === 'max' && a.origem === 'perfil')
  check(!!max, 'agente max no perfil')
  await api('POST', '/perfis/trabalho/claude/excluir', { id: max!.id })
  const jiraCard = (await config()).skills.find((s) => s.name === 'jira-card' && s.origem === 'perfil')!
  await api('POST', '/perfis/trabalho/claude/excluir', { id: jiraCard.id })
  check(!(await config()).agentes.some((a) => a.name === 'max' && a.origem === 'perfil'), 'max saiu da lista')
  await view(`open({ kind: 'lixeira' })`)
  await until(`document.querySelectorAll('.modal .claude-item').length === 2`)
  await shot('lixeira')
  await click('.modal .btn', 'Restaurar')
  await until(`document.querySelectorAll('.modal .claude-item').length === 1`)
  check((await config()).agentes.some((a) => a.name === 'max' || a.name === 'jira-card') || (await config()).skills.some((s) => s.name === 'jira-card'), 'restaurado de volta para o perfil')
  await js(`document.querySelector('.modal-head .icon-btn').click()`)

  // 7. Plugins: desativar ou desinstalar o plugin inteiro.
  await view(`open({ kind: 'plugins' })`)
  await until(`document.querySelectorAll('.modal .claude-item').length > 0`)
  await shot('plugins')
  await js(`document.querySelector('.modal-head .icon-btn').click()`)

  // 8. Perfil Pessoal: a mesma tela, só com o que é dele.
  await select({ kind: 'claude' }, 'pessoal')
  await until(`!!document.querySelector('.claude-tabs') && !document.body.textContent.includes('Lendo…')`)
  await shot('pessoal-vazio')

  // ---------- fase 2: Steve importado chamado por um worker (conversa real curta) ----------
  const trabalhoDir = process.env.PAULOOZA_SHOTS_TRABALHO_DIR
  if (trabalhoDir) {
    await api('PATCH', '/perfis/trabalho', { accountMode: 'pasta', configDir: trabalhoDir })
    const profiles = (): Promise<Prof[]> => api<Prof[]>('GET', '/perfis')
    for (let i = 0; i < 80 && (await profiles()).find((p) => p.id === 'trabalho')!.account.conectada === null; i++) await wait(250)
    check((await profiles()).find((p) => p.id === 'trabalho')!.account.conectada === true, 'conta do Trabalho conectada')
    const before = await config()
    const hadSteve = before.agentes.some((a) => a.name === 'steve' && a.origem === 'perfil')
    if (!hadSteve) {
      const res = await api<{ importados: string[]; erros: string[] }>('POST', '/perfis/trabalho/claude/mac/importar', { ids: ['mac|agente|steve.md'] })
      check(res.importados.includes('steve') && !res.erros.length, 'Steve importado para a conta do Trabalho')
    }
    const steve = (await config()).agentes.find((a) => a.name === 'steve' && a.origem === 'perfil')!
    const conv = await api<{ id: string }>('POST', `/projetos/${proj.id}/conversas`)
    await select({ kind: 'conversa', id: conv.id })
    await api('POST', `/conversas/${conv.id}/mensagens`, {
      text:
        'Teste rápido do Paulooza: abra um worker com o agente "steve" (título "Steve diz oi") e peça só para ele responder, em uma linha, ' +
        '"Steve aqui" e qual é o papel dele no time. Não leia arquivos nem rode comandos. Quando o resultado voltar, me diga em uma linha o que ele respondeu.',
      attachmentIds: []
    })
    const findConv = async (): Promise<Conv> => (await profiles()).flatMap((p) => p.projects).flatMap((p) => p.conversations).find((x) => x.id === conv.id)!
    const start = Date.now()
    let worker: NonNullable<Conv['workers']>[number] | undefined
    for (;;) {
      const cv = await findConv()
      worker = cv.workers?.find((w) => w.agent === 'steve')
      // O teste não deixa nada sair da pasta: qualquer pedido de permissão (do Steve ou da principal) é negado.
      for (const id of [conv.id, worker?.id].filter((x): x is string => !!x))
        for (const m of await api<Msg[]>('GET', `/conversas/${id}/mensagens`))
          if (m.permission?.state === 'pendente') {
            console.log('negando pedido de permissão:', m.text)
            await api('POST', `/conversas/${id}/permissoes/${m.permission.requestId}`, { decision: 'negar' })
          }
      const msgs = await api<Msg[]>('GET', `/conversas/${conv.id}/mensagens`)
      const done = msgs.some((m) => m.role === 'worker' && m.text.includes('terminou'))
      const last = msgs[msgs.length - 1]
      if (done && cv.status !== 'trabalhando' && last?.role === 'claude' && !last.streaming) break
      if (Date.now() - start > 300_000) throw new Error('tempo esgotado esperando o worker do Steve')
      await wait(1000)
    }
    check(!!worker, 'o worker rodou como o agente steve')
    const wmsgs = await api<Msg[]>('GET', `/conversas/${worker!.id}/mensagens`)
    const resposta = wmsgs.filter((m) => m.role === 'claude').map((m) => m.text).join(' ')
    console.log('resposta do Steve:', resposta.slice(0, 300))
    check(/steve/i.test(resposta), 'o Steve respondeu como Steve')
    await wait(800)
    await shot('worker-steve')
    await select({ kind: 'worker', id: worker!.id, parentId: conv.id })
    await wait(800)
    await shot('worker-steve-aberto')
    // Deixa a pasta de verdade como estava.
    if (!hadSteve) {
      await api('POST', '/perfis/trabalho/claude/excluir', { id: steve.id })
      check(!(await config()).agentes.some((a) => a.name === 'steve' && a.origem === 'perfil'), 'Steve de teste tirado da conta do Trabalho')
    }
  }

  console.log('etapa 11: tudo conferido')
  app.quit()
}
