import { test } from 'node:test'
import assert from 'node:assert/strict'
import { matchModel, modelLabel, toOptions, type RawModel } from './models.ts'

// Recorte do que o Claude Code devolve (supportedModels) numa conta Max, 07/12/2026.
const RAW: RawModel[] = [
  { value: 'default', resolvedModel: 'claude-opus-5-5', displayName: 'Default (recommended)', description: 'Opus 5.5 · Best for everyday, complex tasks' },
  { value: 'opus', resolvedModel: 'claude-opus-5-5', displayName: 'Opus 5.5', description: 'For complex work and everyday tasks' },
  { value: 'sonnet', resolvedModel: 'claude-sonnet-5-5', displayName: 'Sonnet 5.5', description: 'Most efficient for simpler tasks' },
  { value: 'fable', resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2', description: 'For your toughest challenges' },
  { value: 'haiku', resolvedModel: 'claude-haiku-5-5', displayName: 'Haiku 5.5', description: 'Fastest for quick answers' },
  { value: 'claude-sonnet-5', resolvedModel: 'claude-sonnet-5', displayName: 'Sonnet 5', overflow: true },
  { value: 'claude-haiku-4-5-20251001', resolvedModel: 'claude-haiku-4-5-20251001', displayName: 'Haiku 4.5', overflow: true }
]

test('toOptions: padrão da conta primeiro, com o nome do modelo, e os antigos em "outros"', () => {
  const o = toOptions(RAW)
  assert.deepEqual(o[0], { value: '', nome: 'Padrão (Opus 5.5)', descricao: 'O que a conta usa sem escolha', id: 'claude-opus-5-5', outro: false })
  assert.deepEqual(
    o.filter((x) => !x.outro).map((x) => x.value),
    ['', 'opus', 'sonnet', 'fable', 'haiku']
  )
  assert.deepEqual(
    o.filter((x) => x.outro).map((x) => x.nome),
    ['Sonnet 5', 'Haiku 4.5']
  )
  assert.equal(o.find((x) => x.value === 'sonnet')?.descricao, 'Mais econômico, para tarefas simples')
})

test('matchModel acha pelo apelido, nome, id e jeito de falar', () => {
  const o = toOptions(RAW)
  assert.equal(matchModel(o, 'sonnet')?.value, 'sonnet')
  assert.equal(matchModel(o, 'Haiku 5.5')?.value, 'haiku')
  assert.equal(matchModel(o, 'claude-fable-5-2')?.value, 'fable')
  assert.equal(matchModel(o, 'Haiku 4.5')?.value, 'claude-haiku-4-5-20251001')
  assert.equal(matchModel(o, 'o sonnet')?.value, 'sonnet')
  assert.equal(matchModel(o, 'gpt-5'), undefined)
  assert.equal(matchModel(o, ''), undefined)
})

test('modelLabel mostra o nome, ou o próprio valor sem a lista', () => {
  const o = toOptions(RAW)
  assert.equal(modelLabel(o, 'sonnet'), 'Sonnet 5.5')
  assert.equal(modelLabel(undefined, 'sonnet'), 'sonnet')
  assert.equal(modelLabel(o, undefined), undefined)
})
