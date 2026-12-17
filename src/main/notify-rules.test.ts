// Testes das notificações. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { asksSomething, forPause, forReminder, forWaiting, plain, shouldShow, type NotifyConversation } from './notify-rules.ts'

const conv: NotifyConversation = { id: 'c1', title: 'Deploy do loja', status: 'esperando', profileId: 'trabalho', profileName: 'Trabalho', projectName: 'Loja' }

test('pedido de permissão: toca som e mostra o que é', () => {
  const n = forWaiting(conv, [
    { id: 'a', role: 'claude', text: 'Vou rodar.' },
    { id: 'b', role: 'permissao', text: 'Rodar um comando', detail: 'git push origin main', permission: { state: 'pendente' } }
  ])!
  assert.equal(n.sound, true)
  assert.equal(n.key, 'perm:c1:b')
  assert.equal(n.body, 'Pede permissão: Rodar um comando · git push origin main')
  assert.equal(n.subtitle, 'Trabalho · Loja')
})

test('respondeu: silencioso, com som só se terminar em pergunta', () => {
  const a = forWaiting(conv, [{ id: 'p', role: 'paulo', text: 'faz' }, { id: 'r', role: 'claude', text: 'Pronto, **deploy** feito.' }])!
  assert.equal(a.sound, false)
  assert.equal(a.body, 'Pronto, deploy feito.')
  const b = forWaiting(conv, [{ id: 'r', role: 'claude', text: 'Achei dois caminhos. Qual você prefere?' }])!
  assert.equal(b.sound, true)
  assert.equal(forWaiting(conv, [{ id: 'r', role: 'claude', text: 'escrevendo', streaming: true }]), undefined)
  assert.equal(forWaiting(conv, [{ id: 'p', role: 'paulo', text: 'oi' }]), undefined)
})

test('erro e conta desconectada: toca som', () => {
  const n = forWaiting(conv, [{ id: 'r', role: 'claude', text: 'ok' }, { id: 'e', role: 'aviso', text: 'O Claude Code parou com um erro.' }])!
  assert.equal(n.sound, true)
  assert.equal(n.key, 'erro:c1:e')
})

test('lembrete toca som; pausa é silenciosa', () => {
  assert.equal(forReminder(conv, { id: 'l', role: 'aviso', text: 'Lembrete das 18h: ver a previsão', lembrete: true }).sound, true)
  const p = forPause({ ...conv, voltaAs: 'amanhã às 11h' })
  assert.equal(p.sound, false)
  assert.equal(p.body, 'Pausada pelo limite de uso do projeto; volta amanhã às 11h.')
  assert.equal(forPause({ ...conv, voltaAs: '14h' }).body, 'Pausada pelo limite de uso do projeto; volta às 14h.')
})

test('textos e pergunta', () => {
  assert.equal(plain('# Título\n- item `x`\n```js\ncode\n```\n[link](http://a)'), 'Título item x (código) link')
  assert.equal(plain('a'.repeat(200)).length, 160)
  assert.equal(plain('touch ~/x.txt e ~~riscado~~'), 'touch ~/x.txt e riscado')
  assert.ok(asksSomething('Quer que eu faça o push?'))
  assert.ok(asksSomething('Posso seguir? **'))
  assert.ok(!asksSomething('Feito. Rodei `x?y`.'))
})

test('não avisa a conversa aberta com o app em primeiro plano', () => {
  assert.equal(shouldShow('c1', true, 'c1'), false)
  assert.equal(shouldShow('c1', true, 'c2'), true)
  assert.equal(shouldShow('c1', false, 'c1'), true)
})

test('agente automático: a notificação traz a novidade, até o Paulo responder', () => {
  const agente = { ...conv, title: 'Meus cards no Jira', projectName: 'Agentes' }
  const msgs = [
    { id: 'a1', role: 'aviso', text: 'Execução das 09:30', execucao: { estado: 'novidade', resumo: 'ABC-1234 foi para Validação.' } },
    { id: 'm1', role: 'claude', text: 'Olhei os cards. **ABC-1234** mudou.' }
  ]
  const n = forWaiting(agente, msgs)!
  assert.equal(n.body, 'ABC-1234 foi para Validação.')
  assert.equal(n.subtitle, 'Trabalho · Agentes')
  assert.equal(n.sound, true)
  const depois = forWaiting(agente, [...msgs, { id: 'p1', role: 'paulo', text: 'qual?' }, { id: 'm2', role: 'claude', text: 'O ABC-1234.' }])!
  assert.equal(depois.body, 'O ABC-1234.')
})
