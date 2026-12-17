// Testes de agentes e do Painel (etapa 9). Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findAgent, listAgents, parseAgent } from './agents.ts'
import { buildPainel, emptyPainel, limparResumo, limparTitulo, moverTarefa, normalizarOrdem, parseColuna, workerColumn, type Coluna, type Tarefa } from './painel.ts'

test('lê o agente: frontmatter com lista, texto entre aspas e corpo como prompt', () => {
  const a = parseAgent(`---
name: bill
description: "Bill, engenheiro. Implementa."
color: green
tools:
  - Bash
  - Read
model: inherit
---

Você é o Bill.
`)!
  assert.equal(a.name, 'bill')
  assert.equal(a.description, 'Bill, engenheiro. Implementa.')
  assert.deepEqual(a.tools, ['Bash', 'Read'])
  assert.equal(a.model, undefined)
  assert.equal(a.prompt, 'Você é o Bill.')
  assert.deepEqual(parseAgent('---\nname: x\ntools: Read, Grep\nmodel: sonnet\n---\nOi')!.tools, ['Read', 'Grep'])
  assert.equal(parseAgent('sem frontmatter'), undefined)
})

test('agentes: o do projeto vale antes do perfil e do Mac', () => {
  const root = mkdtempSync(join(tmpdir(), 'paulooza-agentes-'))
  const mk = (dir: string, name: string, desc: string): void => {
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, `${name}.md`), `---\nname: ${name}\ndescription: ${desc}\n---\nprompt ${desc}`)
  }
  mk(join(root, 'proj', '.claude', 'agents'), 'bill', 'do projeto')
  mk(join(root, 'perfil', 'agents'), 'steve', 'do perfil')
  mk(join(root, 'mac'), 'bill', 'do mac')
  mk(join(root, 'mac'), 'julio', 'do mac')
  const list = listAgents({ projeto: [join(root, 'proj')], perfil: join(root, 'perfil'), mac: join(root, 'mac') })
  assert.deepEqual(list.map((a) => `${a.name}:${a.origem}`).sort(), ['bill:projeto', 'julio:mac', 'steve:perfil'])
  assert.equal(findAgent(list, 'Bill')!.description, 'do projeto')
})

test('painel: cards de worker automáticos nas colunas e tarefas do Claude', () => {
  const data = emptyPainel()
  data.tarefas.push({ id: 't1', titulo: 'Escrever testes', coluna: 'afazer', atualizadoEm: 2 })
  data.tarefas.push({ id: 't2', titulo: 'Revisar PR', coluna: 'validacao', atualizadoEm: 3 })
  data.testes.push({ caso: 'login', status: 'passou', obs: '' }, { caso: 'logout', status: 'falhou', obs: 'erro 500' })
  const v = buildPainel(data, [
    { id: 'w1', parentId: 'c1', titulo: 'backend', status: 'trabalhando', agente: 'bill', branch: 'paulooza/x' },
    { id: 'w2', parentId: 'c1', titulo: 'app', status: 'concluido', resumo: 'feito' }
  ])
  const col = (id: string): string[] => v.colunas.find((c) => c.id === id)!.cards.map((c) => c.titulo)
  assert.deepEqual(col('afazer'), ['Escrever testes'])
  assert.deepEqual(col('fazendo'), ['backend'])
  assert.deepEqual(col('validacao'), ['Revisar PR'])
  assert.deepEqual(col('pronto'), ['app'])
  assert.deepEqual(
    v.resumo.map((r) => `${r.n} ${r.label}`),
    ['1 a fazer', '1 fazendo', '1 validação', '1 pronto', '1 testes passaram', '1 testes falharam']
  )
  assert.equal(workerColumn('esperando'), 'validacao')
  assert.equal(workerColumn('parado'), 'afazer')
})

test('coluna pelo nome que o Claude usar', () => {
  // nomes antigos continuam valendo como sinônimos
  assert.equal(parseColuna('Em andamento'), 'fazendo')
  assert.equal(parseColuna('esperando você'), 'validacao')
  assert.equal(parseColuna('Fazendo'), 'fazendo')
  assert.equal(parseColuna('Validação'), 'validacao')
  assert.equal(parseColuna('Pronto'), 'pronto')
  assert.equal(parseColuna('a fazer'), 'afazer')
  assert.equal(parseColuna('Concluída'), 'pronto')
  assert.throws(() => parseColuna('talvez'))
})

test('painel: mover e reordenar tarefas (o Paulo pela tela, o Claude pela ferramenta)', () => {
  const t = (id: string, coluna: Coluna): Tarefa => ({ id, titulo: id, coluna, atualizadoEm: 0 })
  const base = [t('a', 'afazer'), t('x', 'pronto'), t('b', 'afazer'), t('c', 'afazer')]
  const ordem = (l: Tarefa[], c: Coluna): string[] => l.filter((x) => x.coluna === c).map((x) => x.id)
  assert.deepEqual(ordem(moverTarefa(base, 'c', 'afazer', 0), 'afazer'), ['c', 'a', 'b'])
  assert.deepEqual(ordem(moverTarefa(base, 'a', 'afazer', 2), 'afazer'), ['b', 'c', 'a'])
  assert.deepEqual(ordem(moverTarefa(base, 'b', 'pronto', 0), 'pronto'), ['b', 'x'])
  // sem posição (ferramenta do Claude): fim da coluna; coluna vazia também funciona
  assert.deepEqual(ordem(moverTarefa(base, 'a', 'pronto'), 'pronto'), ['x', 'a'])
  assert.deepEqual(ordem(moverTarefa(base, 'a', 'validacao', 5), 'validacao'), ['a'])
  assert.equal(base[0].coluna, 'afazer') // não muda o array original
  assert.throws(() => moverTarefa(base, 'nada', 'afazer'))
})

test('painel: painel antigo passa a ordem para o array uma vez; o quadro segue o array', () => {
  const data = emptyPainel()
  data.tarefas.push({ id: 'b', titulo: 'B', coluna: 'afazer', atualizadoEm: 5 }, { id: 'a', titulo: 'A', coluna: 'afazer', atualizadoEm: 1 })
  normalizarOrdem(data)
  assert.deepEqual(data.tarefas.map((x) => x.id), ['a', 'b'])
  data.tarefas = moverTarefa(data.tarefas, 'b', 'afazer', 0)
  data.tarefas[1].atualizadoEm = 99
  normalizarOrdem(data) // já ordenado: não reordena
  const v = buildPainel(data, [])
  assert.deepEqual(v.colunas[0].cards.map((c) => c.id), ['b', 'a'])
  assert.equal(limparTitulo('  Revisar   PR '), 'Revisar PR')
  assert.throws(() => limparTitulo('   '))
  assert.equal(limparResumo('  '), undefined)
})
