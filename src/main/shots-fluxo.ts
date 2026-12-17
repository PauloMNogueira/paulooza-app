// Capturas do fluxo pelo Painel (SPEC 17b, item 2a), com o motor de verdade e SEM gastar cota:
// a conta do perfil nesta pasta de dados não está conectada, então o worker do card nasce ligado
// ao card (com a cópia isolada saindo da branch base) e para no aviso de conta, sem chamar o Claude.
// Confere pela API: etapas do projeto, card na primeira etapa, Fazendo abre o worker ligado,
// aprovar junta a branch na base e passa para a próxima etapa, tasks da spec viram cards sem duplicar.
//   npm run screenshots:fluxo
import { app, nativeTheme, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { engineInfo } from './engine-process'

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

type Card = { id: string; titulo: string; tipo: string; resumo?: string; etapa?: { id: string; nome: string }; ligado?: { conversaId: string; status: string }; arquivo?: string; conflito?: boolean }
type Painel = { colunas: { id: string; nome: string; cards: Card[] }[]; etapas?: { id: string; nome: string }[] }
type Conv = { id: string; title: string; status: string; cardId?: string; etapaNome?: string; copias?: { branch: string; caminho: string }[]; modelo?: string }
type Proj = { id: string; name: string; etapas?: { nome: string; modelo?: string }[]; baseBranch?: string; painelWorkers?: Conv[]; archived: Conv[] }
type Prof = { id: string; roots: string[]; account: { conectada: boolean | null }; projects: Proj[] }

export async function takeFluxoScreenshots(win: BrowserWindow, outDir: string): Promise<void> {
  mkdirSync(outDir, { recursive: true })
  win.webContents.on('console-message', (e) => console.log('[renderer]', e.level, e.message))
  win.setFocusable(false)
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
    return (res.status === 204 ? undefined : await res.json()) as T
  }
  const js = <T>(code: string): Promise<T> => win.webContents.executeJavaScript(code) as Promise<T>
  const until = async (code: string, timeout = 10_000): Promise<void> => {
    const start = Date.now()
    while (!(await js<boolean>(code))) {
      if (Date.now() - start > timeout) throw new Error(`tempo esgotado esperando: ${code}`)
      await wait(150)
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
  const check = (ok: boolean, what: string): void => {
    console.log(ok ? 'ok   ' : 'FALHOU', what)
    if (!ok) throw new Error(what)
  }
  const git = (cwd: string, ...args: string[]): string =>
    execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

  // Sem conta: espera o motor saber que a conta do perfil está desconectada (o worker não chama o Claude).
  const start = Date.now()
  let perfis = await api<Prof[]>('GET', '/perfis')
  while (perfis.find((p) => p.id === 'pessoal')!.account.conectada === null && Date.now() - start < 20_000) {
    await wait(300)
    perfis = await api<Prof[]>('GET', '/perfis')
  }
  check(perfis.find((p) => p.id === 'pessoal')!.account.conectada === false, 'sem conta conectada: nada aqui gasta cota')

  // Um repositório de verdade numa raiz temporária do perfil, com main e develop.
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'paulooza-fluxo-')))
  const repo = join(root, 'loja')
  mkdirSync(repo)
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'config', 'user.email', 't@t')
  git(repo, 'config', 'user.name', 't')
  writeFileSync(join(repo, 'README.md'), '# Loja\n')
  git(repo, 'add', '.')
  git(repo, 'commit', '-q', '-m', 'primeiro')
  git(repo, 'branch', 'develop')
  const roots = perfis.find((p) => p.id === 'pessoal')!.roots
  await api('PATCH', '/perfis/pessoal', { roots: [...roots, root] })

  const proj = await api<{ id: string }>('POST', '/perfis/pessoal/projetos', { name: 'Loja de vinhos' })
  const proje = async (): Promise<Proj> => (await api<Prof[]>('GET', '/perfis')).find((p) => p.id === 'pessoal')!.projects.find((p) => p.id === proj.id)!
  let pj = await proje()
  check(pj.etapas?.map((e) => e.nome).join('|') === 'Spec|Tasks|Execução|QA', 'projeto novo: etapas padrão Spec, Tasks, Execução, QA')
  check(!!pj.etapas?.every((e) => e.modelo === 'sonnet'), 'etapas padrão no Sonnet')
  await api('PATCH', `/projetos/${proj.id}`, { pastas: [repo], baseBranch: 'develop' })
  pj = await proje()
  check(pj.baseBranch === 'develop', 'Configurações: branch base do projeto')

  const base = `/projetos/${proj.id}/painel/tarefas`
  const achar = (p: Painel, t: string): { col: string; card: Card } | undefined => {
    for (const c of p.colunas) {
      const card = c.cards.find((k) => k.titulo === t)
      if (card) return { col: c.id, card }
    }
    return undefined
  }
  let p = await api<Painel>('POST', base, { titulo: 'Carrinho de compras', resumo: 'Somar frete e cupom.' })
  await api<Painel>('POST', base, { titulo: 'Fotos dos rótulos', etapa: '' })
  p = await api<Painel>('GET', `/projetos/${proj.id}/painel`)
  check(p.colunas.map((c) => c.nome).join('|') === 'A fazer|Fazendo|Validação|Pronto', 'colunas novas')
  const carrinho = achar(p, 'Carrinho de compras')!.card
  check(carrinho.etapa?.nome === 'Spec', 'card criado pela tela nasce na primeira etapa')
  check(!achar(p, 'Fotos dos rótulos')!.card.etapa, 'card sem etapa é tarefa simples')

  // Arrastar para Fazendo (pela API, como a tela faz): abre o worker da etapa, ligado ao card.
  p = await api<Painel>('PATCH', `${base}/${carrinho.id}`, { coluna: 'fazendo' })
  const ligado = achar(p, 'Carrinho de compras')!
  check(ligado.col === 'fazendo' && !!ligado.card.ligado, 'Fazendo: o card ganha o worker ligado')
  const wid = ligado.card.ligado!.conversaId
  pj = await proje()
  const w = pj.painelWorkers?.find((x) => x.id === wid)
  check(!!w && w.title === 'Spec: Carrinho de compras' && w.cardId === carrinho.id, 'o worker do card aparece embaixo do Painel, com a etapa no título')
  check(w?.modelo === 'sonnet', 'o worker usa o modelo da etapa')
  const copia = w!.copias?.[0]
  check(!!copia && existsSync(copia.caminho), 'o worker roda numa cópia isolada')
  check(git(repo, 'rev-parse', copia!.branch) === git(repo, 'rev-parse', 'develop'), 'a cópia sai da branch base (develop)')
  const msgs = await api<{ role: string; text: string; detail?: string }[]>('GET', `/conversas/${wid}/mensagens`)
  check(msgs.some((m) => m.role === 'worker' && /etapa Spec/.test(m.text)), 'o pedido da etapa chega ao worker')
  // Card sem etapa arrastado para Fazendo: entra na etapa de Execução e abre o worker.
  p = await api<Painel>('PATCH', `${base}/${achar(p, 'Fotos dos rótulos')!.card.id}`, { coluna: 'fazendo' })
  const fotos = achar(p, 'Fotos dos rótulos')!.card
  check(fotos.etapa?.nome === 'Execução' && !!fotos.ligado, 'card sem etapa em Fazendo entra na Execução e abre o worker')

  // O "worker" escreve a spec com tasks na cópia (aqui, o script faz o papel dele) e o card vai para Validação.
  const spec = join(copia!.caminho, 'docs', 'carrinho.md')
  mkdirSync(join(copia!.caminho, 'docs'), { recursive: true })
  writeFileSync(
    spec,
    '# Carrinho\n\nObjetivo: somar frete e cupom.\n\n## Tasks\n\n- [ ] T1 · Somar o frete\n  Tabela por CEP.\n- [ ] T2 · Aplicar cupom\n  Um cupom por pedido.\n- [x] T3 · Já feito\n'
  )
  p = await api<Painel>('PATCH', `${base}/${carrinho.id}`, { coluna: 'validacao', arquivo: spec, resumo: 'Spec escrita com 2 tasks.' })
  check(achar(p, 'Carrinho de compras')!.card.arquivo === spec, 'arquivo .md ligado ao card')

  await js(`window.__paulooza.select({ profile: 'pessoal', selection: { kind: 'painel', projectId: ${JSON.stringify(proj.id)} } })`)
  win.setSize(1440, 900)
  await until(`!!document.querySelector('.board-card.has-worker .bc-arquivo')`)
  await shot('01-card-ligado')
  await shot('01-card-ligado-escuro', 'dark')
  // "Abrir arquivo" só dispara o evento (o editor do painel da direita escuta).
  const evento = await js<{ caminho: string; conversationId: string } | null>(`new Promise((r) => {
    window.addEventListener('paulooza:abrir-arquivo', (e) => r(e.detail), { once: true })
    document.querySelector('.board-card.has-worker .bc-arquivo').click()
    setTimeout(() => r(null), 1000)
  })`)
  check(evento?.caminho === spec && evento.conversationId === wid, 'Abrir arquivo dispara paulooza:abrir-arquivo com caminho e conversa')

  // Aprovar: Validação → Pronto. Junta na develop, arquiva o worker sem memória, tasks viram cards.
  p = await api<Painel>('PATCH', `${base}/${carrinho.id}`, { coluna: 'pronto' })
  check(git(repo, 'show', 'develop:docs/carrinho.md').includes('## Tasks'), 'aprovar junta a branch do worker na develop (merge local)')
  check(git(repo, 'rev-parse', 'main') !== git(repo, 'rev-parse', 'develop'), 'a main não muda')
  check(!existsSync(copia!.caminho), 'a cópia isolada é apagada')
  pj = await proje()
  check(!pj.painelWorkers?.some((x) => x.id === wid) && pj.archived.some((x) => x.id === wid), 'o worker sai da lateral e vai para Arquivadas')
  const fim = await api<{ role: string; text: string }[]>('GET', `/conversas/${wid}/mensagens`)
  check(fim.some((m) => /sem memória/.test(m.text)), 'encerrado sem escrever memória')
  const t1 = achar(p, 'T1 · Somar o frete')
  const t2 = achar(p, 'T2 · Aplicar cupom')
  check(!!t1 && !!t2 && t1.col === 'afazer' && t1.card.etapa?.nome === 'Execução', 'tasks viram cards em A fazer, na etapa Execução')
  check(!achar(p, 'T3 · Já feito'), 'task marcada como feita não vira card')
  check(t1!.card.resumo === 'Tabela por CEP.', 'a linha de detalhe vira o resumo do card')
  check(achar(p, 'Carrinho de compras')!.col === 'pronto', 'a spec dividida em tasks fica em Pronto')

  // Aprovar uma task sem worker: passa para a próxima etapa (QA), em A fazer.
  p = await api<Painel>('PATCH', `${base}/${t2!.card.id}`, { coluna: 'pronto' })
  const qa = achar(p, 'T2 · Aplicar cupom')!
  check(qa.col === 'afazer' && qa.card.etapa?.nome === 'QA', 'aprovar passa para a próxima etapa e volta para A fazer')
  p = await api<Painel>('PATCH', `${base}/${t2!.card.id}`, { coluna: 'pronto' })
  check(achar(p, 'T2 · Aplicar cupom')!.col === 'pronto', 'na última etapa, fica em Pronto')
  const antes = p.colunas.flatMap((c) => c.cards).length
  // Não duplica: a spec já foi dividida.
  p = await api<Painel>('PATCH', `${base}/${carrinho.id}`, { coluna: 'validacao' })
  p = await api<Painel>('PATCH', `${base}/${carrinho.id}`, { coluna: 'pronto' })
  check(p.colunas.flatMap((c) => c.cards).length === antes, 'aprovar de novo não duplica os cards de task')
  check(achar(p, 'Carrinho de compras')!.col === 'pronto', 'a spec já dividida continua em Pronto')

  await until(`[...document.querySelectorAll('.bc-title')].some((e) => e.textContent === 'T1 · Somar o frete')`)
  await shot('02-tasks-viraram-cards')

  // Configurações do projeto: etapas.
  await js(`document.querySelector('.category-add[aria-label="Configurações do projeto"]') && [...document.querySelectorAll('.category')].find((c) => c.textContent.includes('Loja de vinhos')).querySelector('[aria-label="Configurações do projeto"]').click()`)
  await until(`!!document.querySelector('.etapas-list')`)
  await js(`document.querySelector('.etapas-list').scrollIntoView()`)
  await shot('03-etapas')
  await js(`document.querySelector('.modal-foot .btn').click()`)

  // O chat principal: o pedido recebe o estado do Painel (conferido nos testes de regra); a tela não muda.
  nativeTheme.themeSource = 'system'
  console.log('pronto')
  app.exit(0)
}
