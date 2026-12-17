import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { WebSocket } from 'ws'
import { Terminals, parseInput, trimScrollback } from './terminals.ts'

/** WebSocket de mentira: guarda o que o motor manda e deixa a "tela" mandar teclas. */
function fakeWs() {
  const handlers: Record<string, ((d?: unknown) => void)[]> = {}
  const got: { t: string; d?: string; code?: number; cwd?: string }[] = []
  const ws = {
    OPEN: 1,
    readyState: 1,
    send: (s: string) => got.push(JSON.parse(s)),
    on: (ev: string, cb: (d?: unknown) => void) => (handlers[ev] ??= []).push(cb),
    emit: (ev: string, d?: unknown) => handlers[ev]?.forEach((h) => h(d)),
    got,
    text: () => got.filter((m) => m.t === 'out').map((m) => m.d).join('')
  }
  return ws
}

async function until(cond: () => boolean, ms = 5000): Promise<void> {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error('tempo esgotado')
    await new Promise((r) => setTimeout(r, 20))
  }
}

test('trimScrollback guarda o fim e corta numa quebra de linha', () => {
  assert.equal(trimScrollback('abc', 10), 'abc')
  assert.equal(trimScrollback('linha1\nlinha2\nlinha3', 10), 'linha3')
  assert.equal(trimScrollback('x'.repeat(20), 5), 'xxxxx')
})

test('parseInput aceita só teclas e tamanho válidos', () => {
  assert.deepEqual(parseInput('{"t":"in","d":"ls\\r"}'), { t: 'in', d: 'ls\r' })
  assert.deepEqual(parseInput('{"t":"resize","cols":100,"rows":30}'), { t: 'resize', cols: 100, rows: 30 })
  assert.deepEqual(parseInput('{"t":"resize","cols":5000,"rows":30}'), { t: 'resize', cols: 1000, rows: 30 })
  assert.equal(parseInput('{"t":"resize","cols":0,"rows":30}'), undefined)
  assert.equal(parseInput('{"t":"in","d":3}'), undefined)
  assert.equal(parseInput('lixo'), undefined)
})

test('terminal abre na pasta, com a conta do perfil, e sobrevive a trocar de tela', async () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'paulooza-term-')))
  const terms = new Terminals({ env: { ...process.env, SHELL: '/bin/sh', PS1: '$ ' }, log: () => {} })
  try {
    const a = fakeWs()
    await terms.attach('c1', { cwd: dir, configDir: '/tmp/perfil-x' }, a as unknown as WebSocket, { cols: 80, rows: 24 })
    assert.deepEqual(a.got[0], { t: 'cwd', cwd: dir })
    a.emit('message', JSON.stringify({ t: 'in', d: 'echo "P=$(pwd) C=$CLAUDE_CONFIG_DIR T=$TERM"\r' }))
    await until(() => a.text().includes(`P=${dir} C=/tmp/perfil-x T=xterm-256color`))

    // A tela fechou e outra abriu: mesmo shell, com o que já estava escrito.
    a.emit('close')
    const b = fakeWs()
    await terms.attach('c1', { cwd: '/', configDir: '' }, b as unknown as WebSocket, { cols: 100, rows: 30 })
    assert.ok(b.text().includes(`P=${dir}`))
    b.emit('message', JSON.stringify({ t: 'in', d: 'echo "$(pwd)-$(tput cols)"\r' }))
    await until(() => b.text().includes(`${dir}-100`))

    // Encerrar a conversa fecha o shell e avisa a tela.
    terms.kill('c1')
    assert.ok(!terms.has('c1'))
    assert.deepEqual(b.got.at(-1), { t: 'exit', code: 0 })
  } finally {
    terms.killAll()
  }
})

test('shell que sai some da lista e a tela é avisada', async () => {
  const terms = new Terminals({ env: { ...process.env, SHELL: '/bin/sh' }, log: () => {} })
  const a = fakeWs()
  await terms.attach('c2', { cwd: tmpdir() }, a as unknown as WebSocket, { cols: 80, rows: 24 })
  a.emit('message', JSON.stringify({ t: 'in', d: 'exit 3\r' }))
  await until(() => a.got.some((m) => m.t === 'exit'))
  assert.equal(a.got.find((m) => m.t === 'exit')?.code, 3)
  assert.ok(!terms.has('c2'))
})

test('duas telas ao mesmo tempo abrem um shell só', async () => {
  let spawned = 0
  const real = (await import('node-pty')).spawn
  const terms = new Terminals({
    env: { ...process.env, SHELL: '/bin/sh' },
    log: () => {},
    spawn: ((...args: Parameters<typeof real>) => {
      spawned++
      return real(...args)
    }) as typeof real
  })
  try {
    const a = fakeWs()
    const b = fakeWs()
    await Promise.all([
      terms.attach('c3', { cwd: tmpdir() }, a as unknown as WebSocket, { cols: 80, rows: 24 }),
      terms.attach('c3', { cwd: tmpdir() }, b as unknown as WebSocket, { cols: 80, rows: 24 })
    ])
    assert.equal(spawned, 1)
  } finally {
    terms.killAll()
  }
})
