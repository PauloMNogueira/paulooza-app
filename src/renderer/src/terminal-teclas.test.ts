// Testes do atalho ⌘R do terminal. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { teclaParaShell, type TeclaEvento } from './terminal-teclas.ts'

const ev = (o: Partial<TeclaEvento>): TeclaEvento => ({ type: 'keydown', key: 'r', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...o })

test('teclas: ⌘R vira ^R', () => {
  assert.equal(teclaParaShell(ev({ metaKey: true })), '\x12')
  assert.equal(teclaParaShell(ev({ metaKey: true, key: 'R' })), '\x12')
})

test('teclas: as demais não mudam', () => {
  assert.equal(teclaParaShell(ev({})), undefined)
  assert.equal(teclaParaShell(ev({ ctrlKey: true })), undefined)
  assert.equal(teclaParaShell(ev({ metaKey: true, shiftKey: true })), undefined)
  assert.equal(teclaParaShell(ev({ metaKey: true, altKey: true })), undefined)
  assert.equal(teclaParaShell(ev({ metaKey: true, ctrlKey: true })), undefined)
  assert.equal(teclaParaShell(ev({ metaKey: true, key: 'k' })), undefined)
  assert.equal(teclaParaShell(ev({ metaKey: true, type: 'keyup' })), undefined)
})
