import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agendaProblem, describeAgenda, emSilencio, nextRun, whenShort } from './agentes.ts'

// Datas locais (o motor roda no fuso do Mac). 07/12/2026 é segunda-feira.
const at = (y: number, mo: number, d: number, h: number, mi: number): number => new Date(y, mo - 1, d, h, mi).getTime()

test('agendaProblem', () => {
  assert.equal(agendaProblem({ aCadaMin: 30 }), undefined)
  assert.equal(agendaProblem({ horario: '08:30' }), undefined)
  assert.match(agendaProblem({ aCadaMin: 2 })!, /mínimo/)
  assert.match(agendaProblem({ horario: '25:00' })!, /inválido/)
  assert.match(agendaProblem({})!, /quando/)
  assert.match(agendaProblem({ aCadaMin: 30, horario: '08:00' })!, /não os dois/)
})

test('nextRun: todo dia às HH:MM, hoje se ainda não passou, senão amanhã', () => {
  assert.equal(nextRun({ horario: '08:30' }, at(2026, 12, 7, 7, 0)), at(2026, 12, 7, 8, 30))
  assert.equal(nextRun({ horario: '08:30' }, at(2026, 12, 7, 8, 30)), at(2026, 12, 8, 8, 30))
  assert.equal(nextRun({ horario: '08:30' }, at(2026, 12, 7, 9, 0)), at(2026, 12, 8, 8, 30))
})

test('nextRun: dias úteis pula o fim de semana', () => {
  // sexta 11/12 depois das 8h30 → segunda 14/12
  assert.equal(nextRun({ horario: '08:30', diasUteis: true }, at(2026, 12, 11, 10, 0)), at(2026, 12, 14, 8, 30))
  // a cada 30 min, sexta 23h50 → segunda 00:00
  assert.equal(nextRun({ aCadaMin: 30, diasUteis: true }, at(2026, 12, 11, 23, 50)), at(2026, 12, 14, 0, 0))
  // dia útil: segue normal
  assert.equal(nextRun({ aCadaMin: 30, diasUteis: true }, at(2026, 12, 7, 10, 0)), at(2026, 12, 7, 10, 30))
})

test('nextRun: intervalo nunca abaixo de 5 minutos', () => {
  assert.equal(nextRun({ aCadaMin: 1 }, at(2026, 12, 7, 10, 0)), at(2026, 12, 7, 10, 5))
})

test('emSilencio: noite atravessando a meia-noite e fim de semana', () => {
  const s = { inicio: '19:00', fim: '08:00', fimDeSemana: true }
  assert.equal(emSilencio(s, at(2026, 12, 7, 18, 59)), false)
  assert.equal(emSilencio(s, at(2026, 12, 7, 19, 0)), true)
  assert.equal(emSilencio(s, at(2026, 12, 8, 7, 59)), true)
  assert.equal(emSilencio(s, at(2026, 12, 8, 8, 0)), false)
  assert.equal(emSilencio(s, at(2026, 12, 12, 12, 0)), true) // sábado
  assert.equal(emSilencio({ inicio: '12:00', fim: '13:00' }, at(2026, 12, 7, 12, 30)), true)
  assert.equal(emSilencio(undefined, at(2026, 12, 7, 23, 0)), false)
})

test('describeAgenda e whenShort', () => {
  assert.equal(describeAgenda({ aCadaMin: 30 }), 'a cada 30 min')
  assert.equal(describeAgenda({ aCadaMin: 120, diasUteis: true }), 'a cada 2 h · dias úteis')
  assert.equal(describeAgenda({ horario: '08:30' }), 'todo dia às 08:30')
  const now = at(2026, 12, 7, 10, 0)
  assert.equal(whenShort(at(2026, 12, 7, 10, 30), now), 'às 10:30')
  assert.equal(whenShort(at(2026, 12, 8, 8, 30), now), 'amanhã às 08:30')
  assert.equal(whenShort(at(2026, 12, 11, 8, 30), now), 'sex às 08:30')
})
