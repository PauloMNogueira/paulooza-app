import { test } from 'node:test'
import assert from 'node:assert/strict'
import { alternarTarefa, caminhoRelativoA, pareceArquivoMarkdown } from './markdown-tasks.ts'

test('alternarTarefa marca e desmarca a n-ésima tarefa', () => {
  const t = '## Tasks\n- [ ] T1 · login\n  detalhe\n- [x] T2 · tela\n* [ ] T3\n1. [ ] T4\n'
  assert.equal(alternarTarefa(t, 0), t.replace('- [ ] T1', '- [x] T1'))
  assert.equal(alternarTarefa(t, 1), t.replace('- [x] T2', '- [ ] T2'))
  assert.equal(alternarTarefa(t, 2), t.replace('* [ ] T3', '* [x] T3'))
  assert.equal(alternarTarefa(t, 3), t.replace('1. [ ] T4', '1. [x] T4'))
  assert.equal(alternarTarefa(t, 9), t)
})

test('alternarTarefa ignora tarefas dentro de bloco de código', () => {
  const t = '```\n- [ ] não\n```\n- [ ] sim\n'
  assert.equal(alternarTarefa(t, 0), '```\n- [ ] não\n```\n- [x] sim\n')
})

test('caminhoRelativoA', () => {
  assert.equal(caminhoRelativoA('/r/docs/spec.md', 'design.md'), '/r/docs/design.md')
  assert.equal(caminhoRelativoA('/r/docs/spec.md', '../README.md#topo'), '/r/README.md')
  assert.equal(caminhoRelativoA('/r/docs/spec.md', './a%20b.md'), '/r/docs/a b.md')
  assert.equal(caminhoRelativoA('/r/docs/spec.md', 'https://x.com/a.md'), undefined)
  assert.equal(caminhoRelativoA('/r/docs/spec.md', '#secao'), undefined)
  assert.equal(caminhoRelativoA('/r/docs/spec.md', 'img.png'), undefined)
})

test('pareceArquivoMarkdown', () => {
  assert.ok(pareceArquivoMarkdown('docs/spec.md'))
  assert.ok(pareceArquivoMarkdown('SPEC.md'))
  assert.ok(pareceArquivoMarkdown('~/projetos/x/README.md'))
  assert.ok(!pareceArquivoMarkdown('npm run build'))
  assert.ok(!pareceArquivoMarkdown('https://a.com/x.md'))
  assert.ok(!pareceArquivoMarkdown('src/app.ts'))
})
