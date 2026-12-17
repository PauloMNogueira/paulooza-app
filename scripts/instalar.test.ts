// Testes do instalador (npm run instalar) e da versão pela tag git. Rodar: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { busyConversations, parseProcesses, swapApp } from './instalar-lib.ts'
import { buildDateLabel, parseDescribe } from '../src/main/build-version.ts'

test('versão pela tag git: na tag, depois da tag e sem tag', () => {
  assert.deepEqual(parseDescribe('v0.11.0', 'abc1234'), { versao: 'v0.11.0', semver: '0.11.0' })
  assert.deepEqual(parseDescribe('v0.11.0-3-gabc1234', 'abc1234'), { versao: 'v0.11.0-3-gabc1234', semver: '0.11.0' })
  assert.deepEqual(parseDescribe(undefined, 'abc1234'), { versao: 'dev-abc1234' })
  assert.deepEqual(parseDescribe('etapa-10', 'abc1234'), { versao: 'dev-abc1234' }, 'tag fora do formato vX.Y.Z não vale')
  assert.equal(buildDateLabel(new Date(2026, 11, 7, 0, 5)), '07/12/2026 00:05')
})

test('acha as instâncias abertas do Paulooza (e o motor de cada uma), em qualquer pasta', () => {
  const ps = [
    '  91862     1 /Users/p/w/staghorn/dist/mac-arm64/Paulooza.app/Contents/MacOS/Paulooza',
    '  93074     1 /Applications/Paulooza.app/Contents/MacOS/Paulooza',
    '  93384 93074 /Applications/Paulooza.app/Contents/MacOS/Paulooza /Applications/Paulooza.app/Contents/Resources/app/out/main/engine.js',
    '  93390 93074 /Applications/Paulooza.app/Contents/Frameworks/Paulooza Helper (Renderer).app/Contents/MacOS/Paulooza Helper (Renderer) --type=renderer',
    '  95000     1 /Users/p/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .',
    '  95001  600 vim /Applications/Paulooza.app/Contents/MacOS/Paulooza.txt'
  ].join('\n')
  assert.deepEqual(parseProcesses(ps), [
    { pid: 91862, app: '/Users/p/w/staghorn/dist/mac-arm64/Paulooza.app', engines: [] },
    { pid: 93074, app: '/Applications/Paulooza.app', engines: [93384] }
  ])
})

test('conversa trabalhando segura a instalação; parada, esperando ou arquivada não', () => {
  const estado = JSON.stringify({
    conversations: [
      { id: 'a', title: 'ABC-1234 retry PIX', status: 'trabalhando' },
      { id: 'b', title: 'review', status: 'esperando' },
      { id: 'c', title: 'velha', status: 'trabalhando', archived: true },
      { id: 'd', title: 'worker', status: 'trabalhando', parentId: 'a' }
    ]
  })
  assert.deepEqual(busyConversations(estado).map((b) => b.title), ['ABC-1234 retry PIX', 'worker'])
  assert.deepEqual(busyConversations(undefined), [])
  assert.deepEqual(busyConversations('{quebrado'), [])
})

test('troca o .app de uma vez e não deixa sobra; os dados ficam fora do .app', () => {
  const root = mkdtempSync(join(tmpdir(), 'paulooza-instalar-'))
  const mkApp = (dir: string, v: string): string => {
    mkdirSync(join(dir, 'Contents', 'MacOS'), { recursive: true })
    writeFileSync(join(dir, 'Contents', 'Info.plist'), `<plist>${v}</plist>`)
    writeFileSync(join(dir, 'Contents', 'MacOS', 'Paulooza'), v)
    return dir
  }
  const apps = join(root, 'Applications')
  mkdirSync(apps)
  const dest = join(apps, 'Paulooza.app')
  // Primeira instalação: não havia app.
  swapApp(mkApp(join(root, 'b1', 'Paulooza.app'), 'v1'), dest)
  assert.equal(readFileSync(join(dest, 'Contents', 'MacOS', 'Paulooza'), 'utf8'), 'v1')
  // Atualização: troca e apaga o antigo.
  swapApp(mkApp(join(root, 'b2', 'Paulooza.app'), 'v2'), dest)
  assert.equal(readFileSync(join(dest, 'Contents', 'MacOS', 'Paulooza'), 'utf8'), 'v2')
  assert.deepEqual(readdirSync(apps), ['Paulooza.app'], 'nada de .novo nem .antigo sobrando')
  assert.throws(() => swapApp(join(root, 'nao-existe.app'), dest), /Não achei o app novo/)
  assert.ok(existsSync(dest))
})
