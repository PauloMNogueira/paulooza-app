// Testes da navegação lateral dos quadros. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isEditable, wheelToHorizontal } from './board-pan.ts'

test('espaço só navega fora de campos editáveis', () => {
  assert.ok(isEditable({ tagName: 'TEXTAREA' }))
  assert.ok(isEditable({ tagName: 'INPUT', type: 'text' }))
  assert.ok(isEditable({ tagName: 'INPUT' }))
  assert.ok(isEditable({ tagName: 'SELECT' }))
  assert.ok(isEditable({ tagName: 'DIV', isContentEditable: true }))
  assert.ok(!isEditable({ tagName: 'INPUT', type: 'checkbox' }))
  assert.ok(!isEditable({ tagName: 'BUTTON' }))
  assert.ok(!isEditable({ tagName: 'BODY' }))
  assert.ok(!isEditable(null))
})

test('roda: espaço ou shift viram rolagem lateral; trackpad na horizontal fica com o navegador', () => {
  assert.equal(wheelToHorizontal({ deltaX: 0, deltaY: 40, shiftKey: false }, true), 40)
  assert.equal(wheelToHorizontal({ deltaX: 0, deltaY: -30, shiftKey: true }, false), -30)
  assert.equal(wheelToHorizontal({ deltaX: 0, deltaY: 3, shiftKey: false, deltaMode: 1 }, true), 48) // roda em linhas
  assert.equal(wheelToHorizontal({ deltaX: 0, deltaY: 40, shiftKey: false }, false), undefined) // rola a página normal
  assert.equal(wheelToHorizontal({ deltaX: 25, deltaY: 3, shiftKey: false }, true), undefined) // trackpad de lado
  assert.equal(wheelToHorizontal({ deltaX: 40, deltaY: 0, shiftKey: true }, false), undefined) // macOS já converteu
})
