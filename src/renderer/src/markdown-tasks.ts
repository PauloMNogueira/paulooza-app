// Regras puras do editor de markdown (testes em markdown-tasks.test.ts).

const TAREFA = /^(\s*(?:[-*+]|\d+[.)])\s+\[)( |x|X)(\])/gm

/** Marca/desmarca a n-ésima tarefa (`- [ ]`) do texto, na ordem em que aparecem. */
export function alternarTarefa(texto: string, indice: number): string {
  let i = 0
  // Fora de blocos de código: as tarefas dentro de ``` não viram checkbox na leitura.
  const partes = texto.split(/(^```[\s\S]*?^```[^\n]*$)/m)
  return partes
    .map((parte, n) => {
      if (n % 2 === 1) return parte
      return parte.replace(TAREFA, (m, a: string, marca: string, b: string) => (i++ === indice ? `${a}${marca === ' ' ? 'x' : ' '}${b}` : m))
    })
    .join('')
}

/**
 * Link de um .md para outro arquivo de texto local: o caminho completo dele (para abrir no
 * editor). Links da web, âncoras e outros tipos: undefined.
 */
export function caminhoRelativoA(arquivoAtual: string, href: string): string | undefined {
  if (!href || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return undefined
  const semAncora = decodeURIComponent(href.split('#')[0].split('?')[0])
  if (!/\.(md|markdown|mdx|txt)$/i.test(semAncora)) return undefined
  if (semAncora.startsWith('/') || semAncora.startsWith('~')) return semAncora
  const pasta = arquivoAtual.split('/').slice(0, -1)
  for (const p of semAncora.split('/')) {
    if (p === '..') pasta.pop()
    else if (p && p !== '.') pasta.push(p)
  }
  return pasta.join('/')
}

/** `docs/spec.md`, `~/x/README.md`: texto de código no chat que parece um arquivo markdown. */
export function pareceArquivoMarkdown(s: string): boolean {
  return /^[\w~./@-]+\.(md|markdown|mdx)$/i.test(s.trim()) && !s.includes('//')
}
