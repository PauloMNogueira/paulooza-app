// Testes das pastas de trabalho (cópia isolada automática). Rodar: npm test
// Usam repositórios git de verdade numa pasta temporária.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claimFolders, copyRisks, deleteMergedBranch, isRepoRoot, mergeCopy, releaseFolders, removeCopy } from './folders.ts'

const sh = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

/** Repositório com um commit e um remoto (bare) já com a main enviada. */
function setup(): { root: string; repo: string; plain: string; copies: string } {
  const root = mkdtempSync(join(tmpdir(), 'paulooza-pastas-'))
  const remote = join(root, 'remoto.git')
  const repo = join(root, 'loja')
  const plain = join(root, 'notas')
  mkdirSync(repo)
  mkdirSync(plain)
  execFileSync('git', ['init', '--bare', '-q', '-b', 'main', remote])
  sh(repo, 'init', '-q', '-b', 'main')
  sh(repo, 'config', 'user.email', 't@t')
  sh(repo, 'config', 'user.name', 't')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  sh(repo, 'add', '.')
  sh(repo, 'commit', '-q', '-m', 'primeiro')
  sh(repo, 'remote', 'add', 'origin', remote)
  sh(repo, 'push', '-q', 'origin', 'main')
  return { root, repo, plain, copies: join(root, 'copias') }
}

test('primeira conversa fica com a pasta original; a segunda ganha uma cópia isolada', () => {
  const { repo, copies } = setup()
  const owners: Record<string, string> = {}
  const titles: Record<string, string> = { c1: 'ABC-1234 retry PIX' }
  const active = (id: string): string | undefined => titles[id]

  const a = claimFolders({ owners, conversationId: 'c1', title: 'ABC-1234', pastas: [repo], copiesRoot: copies, activeOwner: active })
  assert.deepEqual(a.paths, [repo])
  assert.equal(a.copies.length, 0)
  assert.equal(owners[repo], 'c1')

  const b = claimFolders({ owners, conversationId: 'c2', title: 'review PR 87', pastas: [repo], copiesRoot: copies, activeOwner: active })
  assert.equal(b.copies.length, 1)
  const copy = b.copies[0]
  assert.equal(b.paths[0], copy.path)
  assert.ok(existsSync(join(copy.path, 'a.txt')))
  assert.match(copy.branch, /^paulooza\/review-pr-87-c2$/)
  assert.match(b.notices[0], /loja está ocupada pela conversa "ABC-1234 retry PIX"; criei uma cópia/)
  assert.equal(owners[repo], 'c1', 'a dona continua a mesma')

  // A mesma conversa pedindo a pasta de novo não cria cópia.
  const again = claimFolders({ owners, conversationId: 'c1', title: 'x', pastas: [repo], copiesRoot: copies, activeOwner: active })
  assert.deepEqual(again.paths, [repo])
})

test('quando a dona encerra, a pasta original fica livre', () => {
  const { repo, copies } = setup()
  const owners: Record<string, string> = {}
  const titles: Record<string, string> = { c1: 'dona' }
  claimFolders({ owners, conversationId: 'c1', title: 'a', pastas: [repo], copiesRoot: copies, activeOwner: (id) => titles[id] })
  releaseFolders(owners, 'c1')
  delete titles.c1
  const c = claimFolders({ owners, conversationId: 'c3', title: 'b', pastas: [repo], copiesRoot: copies, activeOwner: (id) => titles[id] })
  assert.deepEqual(c.paths, [repo])
  assert.equal(owners[repo], 'c3')
})

test('dona arquivada ou apagada não segura a pasta', () => {
  const { repo, copies } = setup()
  const owners: Record<string, string> = { [repo]: 'sumiu' }
  const r = claimFolders({ owners, conversationId: 'c1', title: 'a', pastas: [repo], copiesRoot: copies, activeOwner: () => undefined })
  assert.deepEqual(r.paths, [repo])
  assert.equal(owners[repo], 'c1')
})

test('pasta que não é repositório git: avisa e usa a mesma pasta', () => {
  const { plain, copies } = setup()
  assert.equal(isRepoRoot(plain), false)
  const owners: Record<string, string> = { [plain]: 'c1' }
  const r = claimFolders({ owners, conversationId: 'c2', title: 'b', pastas: [plain], copiesRoot: copies, activeOwner: () => 'dona' })
  assert.deepEqual(r.paths, [plain])
  assert.equal(r.copies.length, 0)
  assert.match(r.notices[0], /não é um repositório git/)
})

test('riscos antes de apagar: mudanças não commitadas e commits não enviados', () => {
  const { repo, copies } = setup()
  const owners: Record<string, string> = { [repo]: 'c1' }
  const { copies: [copy] } = claimFolders({ owners, conversationId: 'c2', title: 'b', pastas: [repo], copiesRoot: copies, activeOwner: () => 'dona' })
  assert.deepEqual(copyRisks(copy), [])

  writeFileSync(join(copy.path, 'b.txt'), 'b\n')
  assert.deepEqual(copyRisks(copy), ['loja: 1 arquivo com mudança não commitada'])

  sh(copy.path, 'add', '.')
  sh(copy.path, 'commit', '-q', '-m', 'b')
  assert.deepEqual(copyRisks(copy), [`loja: 1 commit não enviado na branch ${copy.branch}`])

  sh(copy.path, 'push', '-q', 'origin', copy.branch)
  assert.deepEqual(copyRisks(copy), [])
})

test('apagar a cópia: branch enviada some; branch com commits não enviados fica', () => {
  const { repo, copies } = setup()
  const owners: Record<string, string> = { [repo]: 'c1' }
  const claim = (id: string) =>
    claimFolders({ owners, conversationId: id, title: id, pastas: [repo], copiesRoot: copies, activeOwner: () => 'dona' }).copies[0]

  const pushed = claim('c2')
  writeFileSync(join(pushed.path, 'x.txt'), 'x\n')
  sh(pushed.path, 'add', '.')
  sh(pushed.path, 'commit', '-q', '-m', 'x')
  sh(pushed.path, 'push', '-q', 'origin', pushed.branch)
  assert.deepEqual(removeCopy(pushed), { branchKept: false })
  assert.equal(existsSync(pushed.path), false)
  assert.equal(sh(repo, 'branch', '--list', pushed.branch), '')

  const local = claim('c3')
  writeFileSync(join(local.path, 'y.txt'), 'y\n')
  sh(local.path, 'add', '.')
  sh(local.path, 'commit', '-q', '-m', 'y')
  assert.deepEqual(removeCopy(local), { branchKept: true })
  assert.equal(existsSync(local.path), false)
  assert.notEqual(sh(repo, 'branch', '--list', local.branch), '')
  assert.ok(!sh(repo, 'worktree', 'list').includes(local.path))

  // Cópia sem nada novo: apaga a branch também.
  const empty = claim('c4')
  assert.deepEqual(removeCopy(empty), { branchKept: false })
  assert.equal(sh(repo, 'branch', '--list', empty.branch), '')
})

test('worker de card: sempre ganha cópia, saindo da branch base', () => {
  const { repo, copies } = setup()
  sh(repo, 'checkout', '-q', '-b', 'develop')
  writeFileSync(join(repo, 'dev.txt'), 'd\n')
  sh(repo, 'add', '.')
  sh(repo, 'commit', '-q', '-m', 'develop')
  sh(repo, 'checkout', '-q', 'main')
  const owners: Record<string, string> = {}
  const r = claimFolders({ owners, conversationId: 'w1', title: 'Login', pastas: [repo], copiesRoot: copies, activeOwner: () => undefined, alwaysCopyFrom: 'develop' })
  assert.equal(r.copies.length, 1)
  assert.ok(existsSync(join(r.copies[0].path, 'dev.txt')), 'a cópia sai da develop, não do HEAD (main)')
  assert.equal(owners[repo], undefined, 'não vira dona da pasta original')
})

test('juntar o trabalho do card: merge local na base, com commit do que ficou solto', () => {
  const { repo, copies } = setup()
  const r = claimFolders({ owners: {}, conversationId: 'w2', title: 'Spec', pastas: [repo], copiesRoot: copies, activeOwner: () => undefined, alwaysCopyFrom: 'main' })
  const copy = r.copies[0]
  writeFileSync(join(copy.path, 'spec.md'), '# spec\n') // sem commit: o merge faz o commit antes
  const m = mergeCopy(copy, 'main', 'card: Spec')
  assert.ok('ok' in m, JSON.stringify(m))
  assert.ok(existsSync(join(repo, 'spec.md')), 'a main aberta na pasta original recebe o arquivo')
  assert.match(sh(repo, 'log', '-1', '--format=%s'), /card: Spec/)
  removeCopy(copy)
  assert.equal(deleteMergedBranch(copy, 'main'), true)
  assert.equal(sh(repo, 'branch', '--list', copy.branch), '')
})

test('juntar o trabalho do card: base fechada usa worktree temporária; conflito aborta sem mexer na base', () => {
  const { repo, copies } = setup()
  sh(repo, 'branch', 'develop')
  const r = claimFolders({ owners: {}, conversationId: 'w3', title: 'Exec', pastas: [repo], copiesRoot: copies, activeOwner: () => undefined, alwaysCopyFrom: 'develop' })
  const copy = r.copies[0]
  writeFileSync(join(copy.path, 'a.txt'), 'do worker\n')
  sh(copy.path, 'commit', '-q', '-am', 'worker')
  // alguém mexeu na develop no mesmo arquivo
  const tmp = join(copies, 'outra')
  sh(repo, 'worktree', 'add', '-q', tmp, 'develop')
  writeFileSync(join(tmp, 'a.txt'), 'de outro\n')
  sh(tmp, 'commit', '-q', '-am', 'outro')
  const antes = sh(repo, 'rev-parse', 'develop')
  const c = mergeCopy(copy, 'develop', 'card: Exec')
  assert.deepEqual(c, { conflito: true, arquivos: ['a.txt'] })
  assert.equal(sh(repo, 'rev-parse', 'develop'), antes, 'a develop não muda')
  assert.equal(sh(tmp, 'status', '--porcelain'), '', 'o merge foi abortado')
  sh(repo, 'worktree', 'remove', '--force', tmp)
  // sem a develop aberta: merge numa worktree temporária
  const r2 = claimFolders({ owners: {}, conversationId: 'w4', title: 'Exec2', pastas: [repo], copiesRoot: copies, activeOwner: () => undefined, alwaysCopyFrom: 'develop' })
  writeFileSync(join(r2.copies[0].path, 'b.txt'), 'b\n')
  const ok = mergeCopy(r2.copies[0], 'develop', 'card: Exec2')
  assert.ok('ok' in ok, JSON.stringify(ok))
  assert.match(sh(repo, 'show', 'develop:b.txt'), /b/)
  assert.ok(!existsSync(`${r2.copies[0].path}-merge`), 'a worktree temporária some')
  assert.ok('erro' in mergeCopy(r2.copies[0], 'nao-existe', 'x'))
  removeCopy(r2.copies[0])
  assert.equal(deleteMergedBranch(r2.copies[0], 'develop'), true, 'juntada na develop (fechada): apaga a branch')
  assert.equal(deleteMergedBranch(copy, 'develop'), false, 'com conflito, não juntada: a branch fica')
})
