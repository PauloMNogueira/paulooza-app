import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { delta, fromModelUsage, GastoLog, nomeModelo, resumir, total, type RegistroGasto } from './gasto.ts'

const mu = (inp: number, out: number, custo: number, read = 0) => ({ inputTokens: inp, outputTokens: out, cacheReadInputTokens: read, cacheCreationInputTokens: 0, costUSD: custo })

test('fromModelUsage converte e ignora lixo', () => {
  assert.deepEqual(fromModelUsage(undefined), {})
  const u = fromModelUsage({ 'claude-opus-5-5': mu(10, 5, 0.1, 100) })
  assert.deepEqual(u['claude-opus-5-5'], { input: 10, output: 5, cacheRead: 100, cacheWrite: 0, custo: 0.1 })
})

test('delta tira o acumulado anterior', () => {
  const a = fromModelUsage({ opus: mu(10, 5, 0.1) })
  const b = fromModelUsage({ opus: mu(25, 9, 0.3), haiku: mu(3, 1, 0.01) })
  const d = delta(b, a)
  assert.equal(d.opus.input, 15)
  assert.equal(d.opus.output, 4)
  assert.ok(Math.abs(d.opus.custo - 0.2) < 1e-9)
  assert.equal(d.haiku.input, 3)
})

test('delta sem anterior ou com contagem zerada vale inteiro', () => {
  const b = fromModelUsage({ opus: mu(5, 1, 0.01) })
  assert.deepEqual(delta(b, undefined), b)
  const antigo = fromModelUsage({ opus: mu(500, 100, 2) })
  assert.deepEqual(delta(b, antigo), b)
})

test('delta omite modelos sem mudança', () => {
  const a = fromModelUsage({ opus: mu(10, 5, 0.1), haiku: mu(1, 1, 0.001) })
  const b = fromModelUsage({ opus: mu(20, 5, 0.2), haiku: mu(1, 1, 0.001) })
  assert.deepEqual(Object.keys(delta(b, a)), ['opus'])
})

test('nomeModelo', () => {
  assert.equal(nomeModelo('claude-opus-5-5'), 'Opus 5.5')
  assert.equal(nomeModelo('claude-haiku-5-5[1m]'), 'Haiku 5.5')
  assert.equal(nomeModelo('claude-sonnet-4-20250514'), 'Sonnet 4')
  assert.equal(nomeModelo('outro-modelo'), 'outro-modelo')
})

test('resumir agrupa por tipo, item e modelo, só do perfil e do período', () => {
  const r = (at: number, tipo: RegistroGasto['tipo'], conv: string | undefined, custo: number, profileId = 'pessoal', model = 'claude-opus-5-5'): RegistroGasto => ({
    at,
    profileId,
    tipo,
    conversationId: conv,
    titulo: conv ? `t-${conv}` : undefined,
    modelos: fromModelUsage({ [model]: mu(100, 10, custo) })
  })
  const regs = [
    r(1000, 'conversa', 'a', 1),
    r(2000, 'conversa', 'a', 2),
    r(3000, 'agente', 'b', 0.5, 'pessoal', 'claude-haiku-5-5'),
    r(4000, 'triagem', undefined, 0.01, 'pessoal', 'claude-haiku-5-5'),
    r(5000, 'conversa', 'c', 9, 'trabalho'),
    r(10, 'conversa', 'velho', 9)
  ]
  const s = resumir(regs, 'pessoal', 500)
  assert.equal(s.vezes, 4)
  assert.ok(Math.abs(s.total.custo - 3.51) < 1e-9)
  assert.deepEqual(s.porTipo.map((x) => x.tipo), ['conversa', 'agente', 'triagem'])
  assert.equal(s.porItem[0].rotulo, 't-a')
  assert.equal(s.porItem[0].vezes, 2)
  assert.deepEqual(s.porModelo.map((x) => x.rotulo), ['Opus 5.5', 'Haiku 5.5'])
})

test('GastoLog grava por mês e lê a partir de uma data', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gasto-'))
  const log = new GastoLog(dir)
  const jan = new Date(2026, 0, 15).getTime()
  const fev = new Date(2026, 1, 15).getTime()
  const modelos = fromModelUsage({ opus: mu(1, 1, 0.01) })
  log.add({ at: jan, profileId: 'p', tipo: 'conversa', modelos })
  log.add({ at: fev, profileId: 'p', tipo: 'agente', modelos })
  log.add({ at: fev, profileId: 'p', tipo: 'agente', modelos: {} }) // vazio: não grava
  assert.equal(log.ler(0).length, 2)
  assert.deepEqual(log.ler(new Date(2026, 1, 1).getTime()).map((x) => x.tipo), ['agente'])
  assert.equal(total(log.ler(0)[0].modelos).custo, 0.01)
})
