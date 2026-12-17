// Testes dos lembretes. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describe as label, nextFire, onStartup, parseReminderInput, whenLabel, type Reminder } from './reminders.ts'

const now = new Date(2026, 11, 6, 9, 0).getTime() // domingo, 06/12, 9h
const at = (h: number, m = 0, day = 6): number => new Date(2026, 11, day, h, m).getTime()
const rem = (p: Partial<Reminder>): Reminder => ({ id: 'r', conversationId: 'c', pedido: 'x', quando: at(10), criadoEm: now, disparos: 0, ...p })

test('num horário: um disparo só', () => {
  assert.equal(nextFire(rem({}), at(10)), undefined)
})

test('a cada X minutos até tal hora', () => {
  const r = rem({ quando: at(9, 30), aCadaMin: 30, ate: at(11) })
  assert.equal(nextFire(r, at(9, 30)), at(10))
  assert.equal(nextFire(r, at(10)), at(10, 30))
  assert.equal(nextFire(r, at(10, 30)), at(11))
  assert.equal(nextFire(r, at(11)), undefined)
  assert.equal(nextFire(rem({ quando: at(9, 30), aCadaMin: 30 }), at(15, 10)), at(15, 30)) // sem "até": segue
})

test('app reaberto: atrasou pouco dispara, atrasou muito sai, repetição pula os perdidos', () => {
  assert.deepEqual(onStartup(rem({ quando: at(10) }), at(9)), { acao: 'esperar' })
  assert.deepEqual(onStartup(rem({ quando: at(8) }), now), { acao: 'disparar' })
  assert.deepEqual(onStartup(rem({ quando: at(8, 0, 5) - 13 * 3600_000 }), now), { acao: 'acabou' })
  assert.deepEqual(onStartup(rem({ quando: at(8, 50), aCadaMin: 30 }), now), { acao: 'disparar' })
  assert.deepEqual(onStartup(rem({ quando: at(6), aCadaMin: 30, ate: at(12) }), now), { acao: 'pular', quando: at(9, 30) })
  assert.deepEqual(onStartup(rem({ quando: at(6), aCadaMin: 30, ate: at(8) }), now), { acao: 'acabou' })
})

test('textos: quando e repetição', () => {
  assert.equal(whenLabel(at(18), now), 'hoje às 18h')
  assert.equal(whenLabel(at(9, 30, 7), now), 'amanhã às 9h30')
  assert.equal(whenLabel(at(8, 0, 11), now), 'sex às 8h')
  assert.equal(label(rem({ quando: at(9, 30), aCadaMin: 30, ate: at(11) }), now), 'a cada 30 min, próximo hoje às 9h30, até hoje às 11h')
  assert.equal(label(rem({ quando: at(10), aCadaMin: 120 }), now), 'a cada 2h, próximo hoje às 10h')
})

test('pedido do Claude: valida e converte', () => {
  const a = parseReminderInput({ pedido: 'ver a previsão', quando: '2026-12-06T18:00:00' }, now)
  assert.equal(a.quando, at(18))
  const b = parseReminderInput({ pedido: 'checar o deploy', em_minutos: 15 }, now)
  assert.equal(b.quando, now + 15 * 60_000)
  const c = parseReminderInput({ pedido: 'olhar a fila', a_cada_minutos: 30, ate: '2026-12-06T12:00:00' }, now)
  assert.equal(c.quando, at(9, 30))
  assert.equal(c.aCadaMin, 30)
  assert.equal(c.ate, at(12))
  assert.throws(() => parseReminderInput({ pedido: '', em_minutos: 5 }, now), /pedido/)
  assert.throws(() => parseReminderInput({ pedido: 'x', quando: 'amanhã cedo' }, now), /ISO/)
  assert.throws(() => parseReminderInput({ pedido: 'x', quando: '2026-12-06T08:00:00' }, now), /já passou/)
  assert.throws(() => parseReminderInput({ pedido: 'x', a_cada_minutos: 2 }, now), /5 minutos/)
  assert.throws(() => parseReminderInput({ pedido: 'x', em_minutos: 5, ate: '2026-12-06T12:00:00' }, now), /a_cada_minutos/)
})
