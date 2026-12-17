// Testes do Painel do Jira (etapa 10). Rodar: npm test
// Tudo contra o Jira de mentira (jira-fake.ts): nenhum card real é lido ou mexido aqui.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  adfToText,
  boardJql,
  buildBoard,
  fieldValues,
  isEmptyValue,
  parseJiraError,
  textToAdf,
  toField,
  toTransitions,
  transitionTo
} from './jira-board.ts'
import { JiraService, checkKey, parseToolJson } from './jira-service.ts'
import { FakeJiraTools } from './jira-fake.ts'
import { MemorySecret } from './keychain.ts'
import { AtlassianMcp } from './jira-mcp.ts'

const site = { cloudId: 'cloud-falso', site: 'exemplo.atlassian.net', siteUrl: 'https://exemplo.atlassian.net' }

test('quadro: colunas por status na ordem do fluxo, cards por prioridade, épico e link', async () => {
  const svc = new JiraService(new FakeJiraTools())
  const b = await svc.board(site, [])
  assert.deepEqual(
    b.colunas.map((c) => c.nome),
    [
      'Backlog',
      'Pronto para Refinamento',
      'Refinamento Técnico',
      'Plano de Teste',
      'Pronto para Desenvolvimento',
      'Em Desenvolvimento',
      'Code Review',
      'Validar SAC',
      'Pronto'
    ]
  )
  assert.equal(b.total, 11)
  assert.deepEqual(b.projetos, ['MKT', 'NE'])
  const dev = b.colunas.find((c) => c.nome === 'Em Desenvolvimento')!
  assert.deepEqual(dev.cards.map((c) => c.key), ['NE-1012', 'MKT-88']) // High antes de Medium
  const card = dev.cards[0]
  assert.equal(card.url, 'https://exemplo.atlassian.net/browse/NE-1012')
  assert.deepEqual(card.epico, { key: 'NE-900', titulo: 'Pagamento por PIX no estacionamento' })
  assert.equal(card.tipo, 'Tarefa')
  assert.equal(card.prioridade, 'High')
  assert.equal(b.colunas.at(-1)!.categoria, 'pronto')
})

test('quadro: filtro por projeto e JQL dos cards do Paulo', async () => {
  const svc = new JiraService(new FakeJiraTools())
  const b = await svc.board(site, ['NE', 'XYZ'])
  assert.deepEqual(b.filtro, ['NE'])
  assert.equal(b.total, 10)
  assert.ok(b.colunas.every((c) => c.cards.every((k) => k.projeto === 'NE')))
  assert.match(boardJql(['NE']), /^assignee = currentUser\(\) AND project in \(NE\) AND \(statusCategory != Done OR resolved >= -7d\)/)
  assert.doesNotMatch(boardJql(['NE) OR 1=1']), /OR 1=1/) // filtro só aceita chave de projeto
  assert.equal(buildBoard([], site.siteUrl).total, 0)
})

test('transições: campos obrigatórios da tela viram formulário; tipos do Jira', async () => {
  const fake = new FakeJiraTools()
  const svc = new JiraService(fake)
  const ts = await svc.transitions(site, 'NE-1019')
  assert.deepEqual(ts.map((t) => t.para), ['Em Desenvolvimento', 'Pronto'])
  const concluir = ts.find((t) => t.para === 'Pronto')!
  assert.deepEqual(
    concluir.campos.map((c) => [c.id, c.tipo, c.obrigatorio]),
    [
      ['resolution', 'opcao', true],
      ['customfield_10300', 'texto', true]
    ]
  )
  assert.equal(ts.find((t) => t.para === 'Em Desenvolvimento')!.campos.length, 0)
  // pediu os campos da tela junto com as transições
  assert.equal(fake.calls.find((c) => c.name === 'getTransitionsForJiraIssue')!.args.expand, 'transitions.fields')
  assert.equal(toField('x', { schema: { type: 'user' }, name: 'Responsável' })!.tipo, 'no-jira')
  assert.equal(toField('summary', { schema: { type: 'string', system: 'summary' } }), undefined)
  assert.equal(toField('labels', { schema: { type: 'array', items: 'string', system: 'labels' } })!.tipo, 'etiquetas')
  assert.equal(toField('d', { schema: { type: 'string', system: 'description' } })!.tipo, 'texto-longo')
})

test('transições do NE: o validador pede só o que o card ainda não tem', () => {
  const raw = [
    { id: '231', name: 'Plano de teste', to: { name: 'Plano de Teste', statusCategory: { key: 'indeterminate' } } },
    { id: '21', name: 'Voltar', to: { name: 'Pronto para Refinamento', statusCategory: { key: 'new' } } }
  ]
  const ts = toTransitions(raw, {
    projeto: 'NE',
    fields: { customfield_10073: textToAdf('já tem critério'), labels: [], customfield_10117: null, customfield_10232: null }
  })
  assert.deepEqual(ts[0].campos.map((c) => c.id), ['customfield_10117', 'labels', 'customfield_10232'])
  assert.equal(ts[0].campos[0].tipo, 'opcao')
  assert.equal(ts[0].campos[0].opcoes!.find((o) => o.nome === 'P')!.id, '10211')
  assert.equal(ts[1].campos.length, 0)
  // fora do NE, nada do validador
  assert.equal(toTransitions(raw, { projeto: 'MKT', fields: {} })[0].campos.length, 0)
  assert.equal(transitionTo(ts, 'plano de teste')!.id, '231')
  assert.equal(transitionTo(ts, 'Pronto'), undefined)
})

test('transições do NE: 111 pede Histórico de PRs e 121 pede Aprovadores da PR, só se vazios', () => {
  const raw = [
    { id: '111', name: 'Revisão', to: { name: 'Revisão de Código', statusCategory: { key: 'indeterminate' } } },
    { id: '121', name: 'HML', to: { name: 'Enviado para HML', statusCategory: { key: 'indeterminate' } } }
  ]
  const vazio = toTransitions(raw, { projeto: 'NE', fields: { customfield_10169: null, customfield_10228: [] } })
  assert.deepEqual(vazio[0].campos.map((c) => c.id), ['customfield_10169'])
  assert.deepEqual(vazio[1].campos.map((c) => c.id), ['customfield_10228'])
  assert.equal(vazio[1].campos[0].nome, 'Aprovadores da PR')
  const cheio = toTransitions(raw, {
    projeto: 'NE',
    fields: { customfield_10169: textToAdf('PR #1'), customfield_10228: [{ accountId: 'a1' }] }
  })
  assert.equal(cheio[0].campos.length + cheio[1].campos.length, 0)
})

test('formulário: valores viram o corpo da transição (ADF, opção, etiquetas, data) e cobra os vazios', () => {
  const campos = toTransitions(
    [{ id: '231', to: { name: 'Plano de Teste' } }],
    { projeto: 'NE', fields: {} }
  )[0].campos
  assert.throws(() => fieldValues(campos, {}), /Preencha: Tamanho, Categoria \(etiquetas\), Critério de aceitação, Solução técnica/)
  const v = fieldValues(campos, {
    customfield_10117: '10211',
    labels: 'backend, app',
    customfield_10073: 'Linha 1\nLinha 2\n\nOutro parágrafo',
    customfield_10232: 'Usar retry'
  })
  assert.deepEqual(v.customfield_10117, { id: '10211' })
  assert.deepEqual(v.labels, ['backend', 'app'])
  assert.deepEqual(v.customfield_10073, {
    type: 'doc',
    version: 1,
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Linha 1' }, { type: 'hardBreak' }, { type: 'text', text: 'Linha 2' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Outro parágrafo' }] }
    ]
  })
  assert.throws(() => fieldValues(campos, { customfield_10117: '999', labels: 'x', customfield_10073: 'a', customfield_10232: 'b' }), /Tamanho: escolha/)
  const data = [{ id: 'customfield_10225', nome: 'Entrega', tipo: 'data' as const, obrigatorio: true }]
  assert.deepEqual(fieldValues(data, { customfield_10225: '2026-12-20' }), { customfield_10225: '2026-12-20' })
  assert.throws(() => fieldValues(data, { customfield_10225: '20/12' }), /AAAA-MM-DD/)
})

test('mover: sem os campos o Jira recusa e o formulário volta; com eles, o card muda de coluna', async () => {
  const fake = new FakeJiraTools()
  const svc = new JiraService(fake)
  const concluir = (await svc.transitions(site, 'NE-1019')).find((t) => t.para === 'Pronto')!
  // o app cobra os obrigatórios antes de mandar ao Jira
  await assert.rejects(svc.transition(site, 'NE-1019', concluir.id, { resolution: '10000' }), /Preencha: Link da PR/)
  assert.equal(fake.calls.filter((c) => c.name === 'transitionJiraIssue').length, 0)
  const r = await svc.transition(site, 'NE-1019', concluir.id, { resolution: '10000', customfield_10300: 'https://github.com/x/y/pull/1' })
  assert.deepEqual(r, { ok: true })
  const sent = fake.calls.find((c) => c.name === 'transitionJiraIssue')!.args
  assert.deepEqual(sent.transition, { id: '61' })
  assert.deepEqual(sent.fields, { resolution: { id: '10000' }, customfield_10300: 'https://github.com/x/y/pull/1' })
  const b = await svc.board(site, [])
  assert.ok(b.colunas.find((c) => c.nome === 'Pronto')!.cards.some((c) => c.key === 'NE-1019'))
})

test('mover: recusa do Jira mostra a mensagem e os campos apontados', async () => {
  const fake = new FakeJiraTools()
  // um Jira que exige um campo fora da tela (validador desconhecido pelo app)
  const orig = fake.callTool.bind(fake)
  fake.callTool = async (name, args) =>
    name === 'transitionJiraIssue'
      ? { text: 'Erro 400: {"errorMessages":["O card precisa do plano de teste."],"errors":{"customfield_10099":"Plano de Teste é obrigatório"}}', isError: true }
      : orig(name, args)
  const svc = new JiraService(fake)
  const r = await svc.transition(site, 'NE-1012', '41', {})
  assert.equal(r.ok, false)
  if (r.ok) return
  assert.equal(r.erro, 'O card precisa do plano de teste. Plano de Teste é obrigatório')
  assert.deepEqual(r.campos.map((c) => c.id), ['customfield_10099'])
  // transição que sumiu (o card mudou no Jira nesse meio tempo)
  const gone = await svc.transition(site, 'NE-1012', '999', {})
  assert.equal(gone.ok, false)
  assert.deepEqual(parseJiraError('qualquer coisa'), { mensagem: 'qualquer coisa', campos: [] })
})

test('erros de conexão: sem rede, ferramenta ausente e resposta estranha', async () => {
  const fake = new FakeJiraTools()
  fake.offline = true
  await assert.rejects(new JiraService(fake).board(site, []), /Sem conexão com o Jira/)
  const broken = new FakeJiraTools()
  broken.listTools = async () => [{ name: 'getJiraIssue' }]
  await assert.rejects(new JiraService(broken).board(site, []), /não tem a ferramenta searchJiraIssuesUsingJql/)
  const weird = new FakeJiraTools()
  weird.callTool = async () => ({ text: 'Internal error' })
  await assert.rejects(new JiraService(weird).board(site, []), /Resposta inesperada/)
  const denied = new FakeJiraTools()
  denied.callTool = async () => ({ text: '{"errorMessages":["You do not have permission"],"errors":{}}', isError: true })
  await assert.rejects(new JiraService(denied).transitions(site, 'NE-1'), /You do not have permission/)
  assert.throws(() => checkKey('NE-1 OR 1=1'), /inválida/)
  assert.equal(checkKey(' ne-12 '), 'NE-12')
  assert.deepEqual(parseToolJson('Resultado:\n{"a":1}'), { a: 1 })
})

test('MCP real sem credencial: pede login em vez de abrir o navegador sozinho', async () => {
  let opened = 0
  // servidor que não existe: nada sai do Mac
  const mcp = new AtlassianMcp(new MemorySecret(), { log: () => {}, serverUrl: 'http://127.0.0.1:9/mcp', openUrl: () => opened++ })
  assert.equal(await mcp.hasCredentials(), false)
  await assert.rejects(mcp.listTools(), /Sem conexão|expirou|conectar/i)
  assert.equal(opened, 0)
  await mcp.close()
})

test('contexto do card: descrição, critérios e comentários recentes em texto', async () => {
  const ctx = await new JiraService(new FakeJiraTools()).context(site, 'NE-1012')
  assert.equal(ctx.key, 'NE-1012')
  assert.match(ctx.texto, /^Vamos trabalhar no card NE-1012: Retry do PIX/)
  assert.match(ctx.texto, /https:\/\/exemplo\.atlassian\.net\/browse\/NE-1012/)
  assert.match(ctx.texto, /## Descrição\nQuando o provedor do PIX demora/)
  assert.match(ctx.texto, /## Critérios de aceite\nPagamento preso em processando é tentado de novo até 3 vezes\./)
  assert.match(ctx.texto, /- Ana Ribeiro \(03\/12\/2026\): O provedor confirmou/)
  assert.match(ctx.texto, /épico NE-900/)
  assert.ok(ctx.resumo.length < 700)
  const empty = await new JiraService(new FakeJiraTools()).context(site, 'NE-1040')
  assert.match(empty.texto, /\(sem descrição\)/)
  assert.match(empty.texto, /\(nenhum comentário\)/)
})

test('ADF: listas, títulos, menções e quebras', () => {
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: 'Passos' }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'um' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'mention', attrs: { text: '@Ana' } }] }] }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'a' }, { type: 'hardBreak' }, { type: 'text', text: 'b' }] }
    ]
  }
  assert.equal(adfToText(doc), '### Passos\n\n- um\n- @Ana\n\na\nb')
  assert.equal(adfToText('markdown já pronto'), 'markdown já pronto')
  assert.ok(isEmptyValue({ type: 'doc', content: [] }))
  assert.ok(!isEmptyValue(['x']))
})
