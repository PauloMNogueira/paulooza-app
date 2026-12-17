// Testes do limite de uso por projeto. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cleanLimit, overLimit, parseUsage, voltaAsLabel, type AccountUsage } from './usage.ts'

const now = new Date(2026, 11, 6, 9, 0).getTime() // domingo, 06/12, 9h
const h = (n: number): number => now + n * 3600_000
const uso = (cinco: number, semana: number): AccountUsage => ({
  disponivel: true,
  cincoHoras: { pct: cinco, renovaEm: h(3) },
  semana: { pct: semana, renovaEm: h(30) },
  lidoEm: now
})

test('sem regra ou sem uso conhecido, nunca pausa', () => {
  assert.equal(overLimit(undefined, uso(99, 99), now).passou, false)
  assert.equal(overLimit({ semana: 50 }, undefined, now).passou, false)
  assert.equal(overLimit({ semana: 50 }, { disponivel: false, lidoEm: now }, now).passou, false)
})

test('pausa quando a janela chega ao limite e volta na renovação', () => {
  assert.equal(overLimit({ semana: 80 }, uso(10, 79.9), now).passou, false)
  const r = overLimit({ semana: 80 }, uso(10, 80), now)
  assert.ok(r.passou)
  assert.equal(r.ate, h(30))
  assert.match(r.motivo, /80% da semana \(limite do projeto: 80%\)/)
  const c = overLimit({ cincoHoras: 50 }, uso(60, 10), now)
  assert.ok(c.passou)
  assert.equal(c.ate, h(3))
})

test('as duas janelas passaram: só volta quando as duas renovarem', () => {
  const r = overLimit({ cincoHoras: 50, semana: 50 }, uso(60, 60), now)
  assert.ok(r.passou)
  assert.equal(r.ate, h(30))
  assert.match(r.motivo, /janela de 5h.* e .*semana/)
})

test('renovação desconhecida ou já passada: tenta de novo em 15 minutos', () => {
  const u: AccountUsage = { disponivel: true, semana: { pct: 90, renovaEm: now - 1000 }, lidoEm: now }
  const r = overLimit({ semana: 80 }, u, now)
  assert.ok(r.passou)
  assert.equal(r.ate, now + 15 * 60_000)
})

test('"volta às": hoje, amanhã, dia da semana e data', () => {
  assert.equal(voltaAsLabel(new Date(2026, 11, 6, 14, 0).getTime(), now), '14h')
  assert.equal(voltaAsLabel(new Date(2026, 11, 6, 14, 5).getTime(), now), '14h05')
  assert.equal(voltaAsLabel(new Date(2026, 11, 7, 10, 59).getTime(), now), 'amanhã às 10h59')
  assert.equal(voltaAsLabel(new Date(2026, 11, 9, 8, 0).getTime(), now), 'qua às 8h')
  assert.equal(voltaAsLabel(new Date(2026, 11, 20, 8, 0).getTime(), now), '20/12 às 8h')
})

test('lê a resposta do /usage do Claude Code', () => {
  const u = parseUsage(
    {
      rate_limits_available: true,
      rate_limits: {
        five_hour: { utilization: 9, utilization_precise: 8.5, resets_at: '2026-12-06T15:29:59.946799+00:00' },
        seven_day: { utilization: 38, resets_at: '2026-12-07T13:59:59.946820+00:00' }
      }
    },
    now
  )
  assert.equal(u.disponivel, true)
  assert.equal(u.cincoHoras?.pct, 8.5)
  assert.equal(u.semana?.pct, 38)
  assert.equal(u.semana?.renovaEm, Date.parse('2026-12-07T13:59:59.946Z'))
  assert.equal(parseUsage({ rate_limits_available: false, rate_limits: null }, now).disponivel, false)
})

test('limite da tela: 1 a 100 ou vazio', () => {
  assert.deepEqual(cleanLimit({ semana: '80', cincoHoras: '' }), { semana: 80 })
  assert.equal(cleanLimit({}), undefined)
  assert.equal(cleanLimit(null), undefined)
  assert.throws(() => cleanLimit({ semana: 0 }))
  assert.throws(() => cleanLimit({ cincoHoras: 120 }))
})
