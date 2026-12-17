// Testes do fluxo pelo Painel (SPEC 17b, item 2a). Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { anotarNovidade, buildPainel, converterColunas, emptyPainel, novidadesDesde, preencherAssuntos, type Tarefa } from './painel.ts'
import {
  acharEtapa,
  aprovar,
  etapaDasTasks,
  etapasPadrao,
  lerTasks,
  limparEtapas,
  mapearCaminho,
  origemDaTask,
  promptDoCard,
  resumoDoPainel,
  secaoTasks,
  tasksNovas
} from './painel-fluxo.ts'

test('colunas: painel antigo converte uma vez (Em andamento → Fazendo, Esperando você → Validação)', () => {
  const data = emptyPainel()
  const t = (id: string, coluna: string): Tarefa => ({ id, titulo: id, coluna: coluna as Tarefa['coluna'], atualizadoEm: 0 })
  data.tarefas.push(t('a', 'afazer'), t('b', 'andamento'), t('c', 'voce'), t('d', 'pronto'), t('e', 'estranha'))
  assert.equal(converterColunas(data), true)
  assert.deepEqual(
    data.tarefas.map((x) => `${x.id}:${x.coluna}`),
    ['a:afazer', 'b:fazendo', 'c:validacao', 'd:pronto', 'e:afazer']
  )
  // segunda vez não mexe (uma tarefa nova em Fazendo continua lá)
  assert.equal(converterColunas(data), false)
  const v = buildPainel(data, [])
  assert.deepEqual(
    v.colunas.map((c) => c.nome),
    ['A fazer', 'Fazendo', 'Validação', 'Pronto']
  )
})

test('etapas: padrão Spec, Tasks, Execução, QA no Sonnet, e a tela é validada', () => {
  const p = etapasPadrao()
  assert.deepEqual(
    p.map((e) => e.nome),
    ['Spec', 'Tasks', 'Execução', 'QA']
  )
  assert.ok(p.every((e) => e.modelo === 'sonnet' && !e.agente))
  const l = limparEtapas([{ nome: ' Revisão  final ', agente: 'bill', modelo: '' }, { nome: 'Revisão final' }])
  assert.deepEqual(
    l.map((e) => e.id),
    ['revisao-final', 'revisao-final-2']
  )
  assert.equal(l[0].agente, 'bill')
  assert.equal(l[0].modelo, undefined)
  assert.throws(() => limparEtapas([{ nome: '' }]))
  assert.throws(() => limparEtapas('x'))
  assert.equal(acharEtapa(p, 'execução')?.id, 'execucao')
  assert.equal(acharEtapa(p, 'QA')?.id, 'qa')
  assert.equal(acharEtapa(p, 'nada'), undefined)
})

test('aprovar: passa para a próxima etapa; na última (ou sem etapa) fica em Pronto', () => {
  const p = etapasPadrao()
  assert.deepEqual(aprovar(p, 'spec'), { tipo: 'proxima', etapa: p[1] })
  assert.deepEqual(aprovar(p, 'execucao'), { tipo: 'proxima', etapa: p[3] })
  assert.deepEqual(aprovar(p, 'qa'), { tipo: 'fim' })
  assert.deepEqual(aprovar(p, undefined), { tipo: 'fim' })
  assert.deepEqual(aprovar(p, 'sumiu'), { tipo: 'fim' })
})

test('tasks: a etapa dos cards pula a etapa "Tasks" quando a spec já trouxe as tasks', () => {
  const p = etapasPadrao()
  assert.equal(etapaDasTasks(p, 'spec')?.id, 'execucao')
  assert.equal(etapaDasTasks(p, 'tasks')?.id, 'execucao')
  assert.equal(etapaDasTasks(p, 'qa'), undefined)
  const curtas = limparEtapas([{ nome: 'Spec' }, { nome: 'Tasks' }])
  assert.equal(etapaDasTasks(curtas, 'spec')?.id, 'tasks') // sem etapa depois: fica na de Tasks
})

test('tasks: lê a seção "## Tasks" no formato da spec', () => {
  const md = `# Login

## Escopo
- [ ] T9 · isto não é task (fora da seção)

## Tasks

- [ ] T1 · Tela de login
  Campos de e-mail e senha, botão Entrar.
- [x] T2 - Rota POST /login
    Devolve o token.
- [ ] T3: **Testes**
  - cobrir senha errada
  e bloqueio depois de 5 tentativas

Texto solto.
  linha indentada depois de texto solto não é detalhe

### Observações
- [ ] T4 · ainda dentro da seção (### é subseção)

## Riscos
- [ ] T5 · fora`
  const r = lerTasks(md)
  assert.equal(r.secao, true)
  assert.deepEqual(r.tasks, [
    { id: 'T1', titulo: 'Tela de login', detalhe: 'Campos de e-mail e senha, botão Entrar.', feita: false },
    { id: 'T2', titulo: 'Rota POST /login', detalhe: 'Devolve o token.', feita: true },
    { id: 'T3', titulo: 'Testes', detalhe: 'cobrir senha errada e bloqueio depois de 5 tentativas', feita: false },
    { id: 'T4', titulo: 'ainda dentro da seção (### é subseção)', feita: false }
  ])
  assert.deepEqual(lerTasks('# Nada aqui'), { secao: false, tasks: [] })
  // seção existe mas fora do formato: quem chama usa o Haiku
  assert.deepEqual(lerTasks('## Tarefas\n1. fazer a tela\n2. fazer a rota'), { secao: true, tasks: [] })
  assert.equal(secaoTasks('# A\n## Tarefas\n1. tela\n### sub\nx\n## Fim\ny'), '## Tarefas\n1. tela\n### sub\nx')
  assert.equal(secaoTasks('# A'), undefined)
})

test('tasks: não duplica se a aprovação rodar de novo, e pula as feitas', () => {
  const { tasks } = lerTasks('## Tasks\n- [ ] T1 · a\n- [x] T2 · b\n- [ ] T3 · c')
  assert.deepEqual(
    tasksNovas(tasks, 'k1', []).map((t) => t.id),
    ['T1', 'T3']
  )
  assert.deepEqual(
    tasksNovas(tasks, 'k1', [origemDaTask('k1', 'T1')]).map((t) => t.id),
    ['T3']
  )
  assert.deepEqual(
    tasksNovas(tasks, 'k2', [origemDaTask('k1', 'T1')]).map((t) => t.id),
    ['T1', 'T3']
  )
})

test('worker do card: prompt com etapa, card, arquivo e a ferramenta meu_card', () => {
  const p = promptDoCard({ titulo: 'Login', resumo: 'Tela e rota', arquivo: '/r/docs/login.md', base: 'develop' }, etapasPadrao()[2], 'Site')
  assert.match(p, /Card do Painel do projeto "Site": Login/)
  assert.match(p, /Etapa: Execução\. Implemente/)
  assert.match(p, /Arquivo ligado ao card: \/r\/docs\/login\.md/)
  assert.match(p, /branch develop/)
  assert.match(p, /meu_card/)
  assert.match(p, /Validação/)
  assert.doesNotMatch(promptDoCard({ titulo: 'X' }, { id: 'a', nome: 'A' }, 'P'), /Arquivo ligado/)
})

test('caminho na cópia isolada vira o da pasta original depois do merge', () => {
  const copias = [{ path: '/dados/copias/w1/site', original: '/Users/p/projetos/site' }]
  assert.equal(mapearCaminho('/dados/copias/w1/site/docs/a.md', copias), '/Users/p/projetos/site/docs/a.md')
  assert.equal(mapearCaminho('/dados/copias/w1/site-2/a.md', copias), '/dados/copias/w1/site-2/a.md')
  assert.equal(mapearCaminho('/outro/a.md', copias), '/outro/a.md')
})

test('conversa principal: recebe o quadro e as novidades curtas, nunca o texto inteiro', () => {
  const data = emptyPainel()
  anotarNovidade(data, 'Login (Spec) foi para Validação: spec escrita.', 10)
  anotarNovidade(data, '   ', 11)
  anotarNovidade(data, 'x'.repeat(1000), 12)
  assert.equal(data.novidades!.length, 2)
  assert.equal(data.novidades![1].texto.length, 300)
  assert.deepEqual(
    novidadesDesde(data, 10).map((n) => n.em),
    [12]
  )
  for (let i = 0; i < 40; i++) anotarNovidade(data, `n${i}`, 100 + i)
  assert.equal(data.novidades!.length, 30)

  const txt = resumoDoPainel(
    [
      { nome: 'A fazer', cards: [{ id: 'k1', titulo: 'Login', etapa: 'Spec' }] },
      { nome: 'Fazendo', cards: [] },
      { nome: 'Validação', cards: [{ id: 'k2', titulo: 'Rota', etapa: 'Execução', worker: 'concluído', resumo: 'r'.repeat(500), conflito: true }] }
    ],
    ['Rota foi para Validação']
  )
  assert.match(txt, /A fazer:\n {2}- k1 · Login \[Spec\]/)
  assert.doesNotMatch(txt, /Fazendo:/)
  assert.match(txt, /k2 · Rota \[Execução, worker concluído, CONFLITO\]: r+…/)
  assert.ok(!txt.includes('r'.repeat(200)))
  assert.match(txt, /Novidades desde a sua última mensagem:\n- Rota foi para Validação/)
  const muitos = resumoDoPainel([{ nome: 'A fazer', cards: Array.from({ length: 5 }, (_, i) => ({ id: `k${i}`, titulo: 't' })) }], [], 3)
  assert.match(muitos, /mais 2 cards/)
})

test('quadro: o card mostra etapa, worker ligado, arquivo, base e conflito', () => {
  const data = emptyPainel()
  data.tarefas.push({
    id: 'k1',
    titulo: 'Login',
    coluna: 'validacao',
    atualizadoEm: 0,
    etapa: 'spec',
    workerId: 'w9',
    arquivo: '/r/a.md',
    base: 'develop',
    conflito: true
  })
  const v = buildPainel(data, [], etapasPadrao(), { w9: { status: 'concluido', agente: 'ada' } })
  const card = v.colunas.find((c) => c.id === 'validacao')!.cards[0]
  assert.deepEqual(card.etapa, { id: 'spec', nome: 'Spec' })
  assert.deepEqual(card.ligado, { status: 'concluido', agente: 'ada', conversaId: 'w9' })
  assert.equal(card.arquivo, '/r/a.md')
  assert.equal(card.base, 'develop')
  assert.equal(card.conflito, true)
})

test('assunto: o card de task diz de que spec veio (na tela, no resumo, no prompt e nos cards antigos)', () => {
  const data = emptyPainel()
  data.tarefas.push(
    { id: 'spec', titulo: 'Campos ao mover', coluna: 'pronto', atualizadoEm: 0, etapa: 'tasks', dividido: true },
    { id: 'k1', titulo: 'T1 · Guardar validadores', coluna: 'afazer', atualizadoEm: 0, etapa: 'execucao', origem: 'spec#T1' },
    { id: 'k2', titulo: 'T2 · Outra', coluna: 'afazer', atualizadoEm: 0, etapa: 'execucao', origem: 'sumiu#T2' },
    { id: 'k3', titulo: 'Simples', coluna: 'afazer', atualizadoEm: 0 }
  )
  // cards antigos (sem assunto) ganham o título da spec, enquanto ela existe; spec excluída fica sem
  assert.equal(preencherAssuntos(data), true)
  assert.equal(data.tarefas[1].assunto, 'Campos ao mover')
  assert.equal(data.tarefas[2].assunto, undefined)
  assert.equal(data.tarefas[3].assunto, undefined)
  assert.equal(preencherAssuntos(data), false)
  const v = buildPainel(data, [], etapasPadrao())
  const cards = v.colunas.find((c) => c.id === 'afazer')!.cards
  assert.equal(cards[0].assunto, 'Campos ao mover')
  assert.equal('assunto' in cards[2], false)
  const txt = resumoDoPainel([{ nome: 'A fazer', cards: [{ id: 'k1', titulo: 'T1 · Guardar', etapa: 'Execução', assunto: 'Campos ao mover' }] }], [])
  assert.match(txt, /k1 · T1 · Guardar \[de "Campos ao mover", Execução\]/)
  assert.match(promptDoCard({ titulo: 'T1 · Guardar', assunto: 'Campos ao mover' }, etapasPadrao()[2], 'P'), /^Card do Painel do projeto "P": T1 · Guardar \(do trabalho "Campos ao mover"\)/)
})
