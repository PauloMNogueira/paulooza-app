import test from 'node:test'
import assert from 'node:assert/strict'
import { acharCard, colunaPorFato, comFatos, fatosDoCard, lerComando } from './painel-eventos.ts'
import type { Tarefa } from './painel.ts'

const t = (id: string, titulo: string): Tarefa => ({ id, titulo, coluna: 'afazer', atualizadoEm: 0 })

test('lerComando: só os comandos do app; o resto segue para o Claude', () => {
  assert.equal(lerComando('oi, tudo bem?'), undefined)
  assert.equal(lerComando('/code-review high'), undefined)
  assert.deepEqual(lerComando('/painel'), { tipo: 'painel' })
  assert.deepEqual(lerComando('  /Ajuda '), { tipo: 'ajuda' })
  assert.deepEqual(lerComando('/card  Corrigir   o login'), { tipo: 'card', titulo: 'Corrigir o login' })
  assert.deepEqual(lerComando('/nota decidi usar SQLite'), { tipo: 'nota', texto: 'decidi usar SQLite' })
  assert.deepEqual(lerComando('/aprovar abc'), { tipo: 'aprovar', ref: 'abc' })
  assert.equal(lerComando('/card')?.tipo, 'erro')
  assert.equal(lerComando('/nota')?.tipo, 'erro')
})

test('lerComando /mover: com "para" ou com a coluna no fim', () => {
  assert.deepEqual(lerComando('/mover login para fazendo'), { tipo: 'mover', ref: 'login', coluna: 'fazendo' })
  assert.deepEqual(lerComando('/mover login antigo para a fazer'), { tipo: 'mover', ref: 'login antigo', coluna: 'afazer' })
  assert.deepEqual(lerComando('/mover 9d1 validação'), { tipo: 'mover', ref: '9d1', coluna: 'validacao' })
  assert.deepEqual(lerComando('/mover tela de login a fazer'), { tipo: 'mover', ref: 'tela de login', coluna: 'afazer' })
  assert.equal(lerComando('/mover login')?.tipo, 'erro')
  assert.equal(lerComando('/mover login para lugar-nenhum')?.tipo, 'erro')
  assert.equal(lerComando('/mover')?.tipo, 'erro')
})

test('acharCard: id, título e ambiguidade', () => {
  const lista = [t('9d166199', 'Painel automático'), t('9d2aaaaa', 'Painel arrastável'), t('4ac91b3b', 'Microfone')]
  assert.deepEqual(acharCard(lista, '4ac'), { tarefa: lista[2] })
  assert.deepEqual(acharCard(lista, 'microfone'), { tarefa: lista[2] })
  assert.deepEqual(acharCard(lista, 'AUTOMATICO'), { tarefa: lista[0] })
  assert.deepEqual(acharCard(lista, '9d166'), { tarefa: lista[0] })
  const amb = acharCard(lista, 'painel')
  assert.ok('erro' in amb && /Mais de um/.test(amb.erro))
  const amb2 = acharCard(lista, '9d')
  assert.ok('erro' in amb2)
  const nada = acharCard(lista, 'zzz')
  assert.ok('erro' in nada && /Não achei/.test(nada.erro))
  assert.deepEqual(acharCard([t('a1b2c3d4', 'Login'), t('b2c3d4e5', 'Login social')], 'login'), { tarefa: t('a1b2c3d4', 'Login') })
})

test('colunaPorFato: o worker move o card, nunca para Pronto', () => {
  assert.equal(colunaPorFato('comecou', 'validacao'), 'fazendo')
  assert.equal(colunaPorFato('comecou', 'afazer'), 'fazendo')
  assert.equal(colunaPorFato('comecou', 'fazendo'), undefined)
  assert.equal(colunaPorFato('comecou', 'pronto'), undefined)
  for (const f of ['terminou', 'commit', 'pr'] as const) {
    assert.equal(colunaPorFato(f, 'fazendo'), 'validacao')
    assert.equal(colunaPorFato(f, 'validacao'), undefined)
    assert.equal(colunaPorFato(f, 'pronto'), undefined)
  }
})

test('fatos no resumo: troca o sufixo antigo em vez de empilhar', () => {
  assert.equal(fatosDoCard({ commits: 1 }), '1 commit')
  assert.equal(fatosDoCard({ commits: 3, pr: { numero: 12 } }), '3 commits · PR #12')
  assert.equal(fatosDoCard({}), '')
  assert.equal(comFatos('Feito o login.', '2 commits'), 'Feito o login. [2 commits]')
  assert.equal(comFatos('Feito o login. [2 commits]', '3 commits · PR #4'), 'Feito o login. [3 commits · PR #4]')
  assert.equal(comFatos('Feito. [2 commits]', ''), 'Feito.')
  assert.equal(comFatos(undefined, '1 commit'), '[1 commit]')
})
