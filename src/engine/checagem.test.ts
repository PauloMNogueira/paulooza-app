import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checagemProblem, comparar, fotografar, limparChecagem } from './checagem.ts'
import type { JiraBoard } from '../renderer/src/api/types.ts'

const card = (key: string, status: string) => ({ key, titulo: `T ${key}`, tipo: 'Task', url: '', status, categoria: 'andamento' as const, projeto: 'ABC' })
const board = (cards: ReturnType<typeof card>[]): JiraBoard =>
  ({ atualizadoAs: '10:00', colunas: [{ id: 'x', nome: 'x', categoria: 'andamento', cards }], projetos: ['ABC'], filtro: [], total: cards.length }) as JiraBoard
const cfg = { tipo: 'jira' as const, review: ['Code Review'], aprovados: ['Aprovado'] }

test('fotografar guarda só os status vigiados, sem diferenciar maiúsculas', () => {
  const f = fotografar(board([card('ABC-1', 'code review'), card('ABC-2', 'Aprovado'), card('ABC-3', 'Backlog')]), cfg)
  assert.deepEqual(Object.keys(f), ['ABC-1', 'ABC-2'])
  assert.equal(f['ABC-1'].grupo, 'review')
  assert.equal(f['ABC-2'].grupo, 'aprovado')
})

test('comparar: igual não é novidade (o modelo não é chamado)', () => {
  const f = fotografar(board([card('ABC-1', 'Code Review')]), cfg)
  assert.equal(comparar(f, f).novidade, false)
  assert.equal(comparar(f, { ...f }).texto, '')
})

test('comparar: card novo ou que mudou de status é novidade', () => {
  const a = fotografar(board([card('ABC-1', 'Code Review')]), cfg)
  const b = fotografar(board([card('ABC-1', 'Aprovado'), card('ABC-2', 'Code Review')]), cfg)
  const d = comparar(a, b)
  assert.equal(d.novidade, true)
  assert.deepEqual(d.entraram, ['ABC-2'])
  assert.deepEqual(d.mudaram, ['ABC-1'])
})

test('comparar: só sair dos status vigiados não acorda o modelo, mas fica no texto', () => {
  const a = fotografar(board([card('ABC-1', 'Code Review')]), cfg)
  const d = comparar(a, {})
  assert.equal(d.novidade, false)
  assert.deepEqual(d.sairam, ['ABC-1'])
  assert.match(d.texto, /ABC-1/)
})

test('comparar: primeira vez, tudo que está lá é novidade', () => {
  const d = comparar(undefined, fotografar(board([card('ABC-1', 'Code Review')]), cfg))
  assert.equal(d.novidade, true)
})

test('checagemProblem e limparChecagem', () => {
  assert.equal(checagemProblem(undefined), undefined)
  assert.match(checagemProblem({ tipo: 'jira', review: [' '], aprovados: [] })!, /ao menos um/)
  assert.deepEqual(limparChecagem({ tipo: 'jira', review: [' A ', 'A', ''], aprovados: ['B'] }), { tipo: 'jira', review: ['A'], aprovados: ['B'] })
})
