import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ArquivoErro, lerArquivo, listarMarkdown, ordenarMarkdown, problemaCaminho, resolverCaminho, salvarArquivo } from './arquivos.ts'

const base = (): string => mkdtempSync(join(tmpdir(), 'arquivos-'))

test('resolverCaminho: relativo vem da pasta da conversa', () => {
  assert.equal(resolverCaminho('docs/spec.md', '/x/proj'), '/x/proj/docs/spec.md')
  assert.equal(resolverCaminho('/a/b.md', '/x'), '/a/b.md')
  assert.throws(() => resolverCaminho('a.md', undefined), ArquivoErro)
  assert.throws(() => resolverCaminho('  ', '/x'), ArquivoErro)
})

test('problemaCaminho: só texto e só dentro das pastas permitidas', () => {
  const d = base()
  assert.equal(problemaCaminho(join(d, 'a.md'), [d]), undefined)
  assert.equal(problemaCaminho(join(d, 'sub', 'b.TXT'), [d]), undefined)
  assert.match(problemaCaminho(join(d, 'a.ts'), [d]) ?? '', /só markdown/)
  assert.match(problemaCaminho('/etc/hosts.md', [d]) ?? '', /fora das pastas/)
  assert.match(problemaCaminho(join(d, '..', 'fora.md'), [d]) ?? '', /fora das pastas/)
})

test('problemaCaminho: link simbólico para fora não vale', () => {
  const d = base()
  const fora = base()
  writeFileSync(join(fora, 'segredo.md'), 'x')
  symlinkSync(join(fora, 'segredo.md'), join(d, 'link.md'))
  assert.match(problemaCaminho(join(d, 'link.md'), [d]) ?? '', /fora das pastas/)
})

test('ler e salvar com conferência de mudança no disco', () => {
  const d = base()
  const f = join(d, 'spec.md')
  writeFileSync(f, '# Spec\n')
  const lido = lerArquivo(f, [d])
  assert.equal(lido.texto, '# Spec\n')
  const { mtime } = salvarArquivo(f, '# Spec v2\n', lido.mtime, [d])
  assert.equal(lerArquivo(f, [d]).texto, '# Spec v2\n')
  // Alguém mexeu depois: recusa com 409.
  utimesSync(f, new Date(), new Date(mtime + 5000))
  assert.throws(
    () => salvarArquivo(f, 'meu', mtime, [d]),
    (e: unknown) => e instanceof ArquivoErro && e.status === 409
  )
  // "Manter o meu": força.
  salvarArquivo(f, 'meu', mtime, [d], true)
  assert.equal(lerArquivo(f, [d]).texto, 'meu')
})

test('salvar arquivo novo sem mtime; existente sem mtime recusa', () => {
  const d = base()
  salvarArquivo(join(d, 'novo.md'), 'oi', undefined, [d])
  assert.throws(() => salvarArquivo(join(d, 'novo.md'), 'de novo', undefined, [d]), ArquivoErro)
})

test('lerArquivo: inexistente e fora', () => {
  const d = base()
  assert.throws(() => lerArquivo(join(d, 'nada.md'), [d]), (e: unknown) => e instanceof ArquivoErro && e.status === 404)
  assert.throws(() => lerArquivo('/etc/x.md', [d]), (e: unknown) => e instanceof ArquivoErro && e.status === 403)
})

test('listarMarkdown sem git: anda pela pasta e pula node_modules', () => {
  const d = base()
  mkdirSync(join(d, 'docs'))
  mkdirSync(join(d, 'node_modules', 'x'), { recursive: true })
  mkdirSync(join(d, 'src', 'a'), { recursive: true })
  writeFileSync(join(d, 'README.md'), '')
  writeFileSync(join(d, 'docs', 'spec.md'), '')
  writeFileSync(join(d, 'src', 'a', 'notas.md'), '')
  writeFileSync(join(d, 'node_modules', 'x', 'README.md'), '')
  writeFileSync(join(d, 'src', 'a', 'x.ts'), '')
  assert.deepEqual(listarMarkdown(d), ['README.md', 'docs/spec.md', 'src/a/notas.md'])
})

test('ordenarMarkdown: raiz, docs/specs, resto', () => {
  assert.deepEqual(ordenarMarkdown(['z/b.md', 'docs/a.md', 'SPEC.md', 'specs/x.md', 'a/c.md', 'SPEC.md']), [
    'SPEC.md',
    'docs/a.md',
    'specs/x.md',
    'a/c.md',
    'z/b.md'
  ])
})
