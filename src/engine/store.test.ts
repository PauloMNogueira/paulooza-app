// Testes do que a Store arruma ao reabrir o app. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Store } from './store.ts'

test('pedido de permissão aberto quando o app fechou vira cancelado ao reabrir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paulooza-store-'))
  mkdirSync(join(dir, 'mensagens'))
  writeFileSync(
    join(dir, 'estado.json'),
    JSON.stringify({
      version: 1,
      profiles: [],
      projects: [],
      conversations: [{ id: 'c1', profileId: 'trabalho', projectId: 'p1', title: 't', status: 'esperando', pendentes: 1, createdAt: 1 }],
      order: { projects: {}, conversations: {} },
      permissoesV2: true
    })
  )
  writeFileSync(
    join(dir, 'mensagens', 'c1.json'),
    JSON.stringify([
      { id: 'a', at: 1, role: 'permissao', text: 'Ler', permission: { requestId: 'r1', tool: 'Read', state: 'permitido' } },
      { id: 'b', at: 2, role: 'permissao', text: 'Rodar', permission: { requestId: 'r2', tool: 'Bash', state: 'pendente' } }
    ])
  )

  const store = new Store(dir)
  const conv = store.conversation('c1')!
  assert.equal(conv.status, 'parado')
  assert.equal(conv.pendentes, undefined)

  const msgs = store.getMessages('c1')
  assert.equal(msgs[0].permission?.state, 'permitido')
  assert.equal(msgs[1].permission?.state, 'cancelado')

  store.flush()
  const saved = JSON.parse(readFileSync(join(dir, 'mensagens', 'c1.json'), 'utf8'))
  assert.equal(saved[1].permission.state, 'cancelado')
})

test('validadores aprendidos do Jira são guardados, sem repetir, e sobrevivem a reabrir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'paulooza-store-'))
  const s = new Store(dir)
  assert.equal(s.aprenderValidadores('121', ['customfield_10228']), false, 'sem Jira conectado não grava')
  s.state.jira = { cloudId: 'c1', site: 'x', siteUrl: 'https://x.atlassian.net' }
  assert.deepEqual(s.validadoresAprendidos('121'), [])
  s.aprenderValidadores('121', ['customfield_10228'])
  s.aprenderValidadores('121', ['customfield_10228', 'customfield_10169'])
  s.aprenderValidadores('111', ['customfield_10169'])
  assert.deepEqual(s.validadoresAprendidos('121'), ['customfield_10228', 'customfield_10169'])
  s.flush()
  const reaberta = new Store(dir)
  assert.deepEqual(reaberta.state.jira?.validadores, {
    '121': ['customfield_10228', 'customfield_10169'],
    '111': ['customfield_10169']
  })
})
