// Testes do arrastar no Painel do projeto. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { aplicarMovimento, destinoDoArraste, type ColunaId } from './painel-dnd.ts'

type C = { id: string; tipo: 'tarefa' | 'worker' }
const quadro = (): { id: ColunaId; cards: C[] }[] => [
  { id: 'afazer', cards: [{ id: 'a', tipo: 'tarefa' }, { id: 'b', tipo: 'tarefa' }, { id: 'c', tipo: 'tarefa' }] },
  { id: 'fazendo', cards: [{ id: 'w:1', tipo: 'worker' }, { id: 'd', tipo: 'tarefa' }] },
  { id: 'validacao', cards: [] },
  { id: 'pronto', cards: [] }
]
const ids = (q: { id: ColunaId; cards: C[] }[], col: ColunaId): string[] => q.find((c) => c.id === col)!.cards.map((k) => k.id)

test('painel: reordenar na mesma coluna usa o lugar da tarefa de baixo', () => {
  assert.deepEqual(destinoDoArraste(quadro(), 'a', 'c'), { coluna: 'afazer', posicao: 2 })
  assert.deepEqual(destinoDoArraste(quadro(), 'c', 'a'), { coluna: 'afazer', posicao: 0 })
  assert.equal(destinoDoArraste(quadro(), 'b', 'b'), undefined)
  assert.equal(destinoDoArraste(quadro(), 'b', 'col:afazer'), undefined)
})

test('painel: outra coluna entra no lugar do card alvo, ou no fim se soltar na coluna', () => {
  assert.deepEqual(destinoDoArraste(quadro(), 'a', 'd'), { coluna: 'fazendo', posicao: 0 })
  assert.deepEqual(destinoDoArraste(quadro(), 'a', 'col:fazendo'), { coluna: 'fazendo', posicao: 1 })
  assert.deepEqual(destinoDoArraste(quadro(), 'a', 'col:validacao'), { coluna: 'validacao', posicao: 0 })
  // sobre um worker: topo das tarefas
  assert.deepEqual(destinoDoArraste(quadro(), 'b', 'w:1'), { coluna: 'fazendo', posicao: 0 })
})

test('painel: card de worker não arrasta', () => {
  assert.equal(destinoDoArraste(quadro(), 'w:1', 'col:pronto'), undefined)
})

test('painel: a tela aplica o movimento antes do motor responder, workers no topo', () => {
  const q = aplicarMovimento(quadro(), 'a', 'fazendo', 0)
  assert.deepEqual(ids(q, 'afazer'), ['b', 'c'])
  assert.deepEqual(ids(q, 'fazendo'), ['w:1', 'a', 'd'])
  assert.deepEqual(ids(aplicarMovimento(quadro(), 'a', 'afazer', 2), 'afazer'), ['b', 'c', 'a'])
})
