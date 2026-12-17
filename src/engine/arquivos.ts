// Editor de markdown do painel da direita (SPEC seção 17b, item 2b): ler, salvar e listar os
// .md de uma conversa. Só texto (markdown e .txt) e só dentro das pastas permitidas: raízes do
// perfil, pastas da conversa (inclusive a cópia isolada) e a pasta do app (memória).
//
// Sem dependências do resto do motor, para os testes rodarem com `node --test`.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync, realpathSync, statSync, writeFileSync, existsSync } from 'node:fs'
import { extname, isAbsolute, join, relative, resolve } from 'node:path'
import { expandHome, insideRoots } from './paths.ts'

export const EXTENSOES = ['.md', '.markdown', '.mdx', '.txt']
export const MAX_BYTES = 2 * 1024 * 1024
const MAX_LISTA = 400
const PULAR = new Set(['node_modules', '.git', 'dist', 'out', 'build', '.next', 'vendor', '.venv', 'Pods'])

export class ArquivoErro extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Caminho completo: absoluto/~ como veio; relativo, a partir da pasta da conversa. */
export function resolverCaminho(caminho: string, cwd: string | undefined): string {
  const c = caminho.trim()
  if (!c) throw new ArquivoErro(400, 'Diga qual arquivo.')
  if (c.startsWith('~') || isAbsolute(c)) return resolve(expandHome(c))
  if (!cwd) throw new ArquivoErro(400, 'Esta conversa ainda não tem pasta: use o caminho completo.')
  return resolve(cwd, c)
}

/** O arquivo pode ser aberto no editor? Devolve o problema em português, ou undefined. */
export function problemaCaminho(full: string, permitidas: string[]): string | undefined {
  if (!EXTENSOES.includes(extname(full).toLowerCase())) return 'O editor abre só markdown e texto (.md, .markdown, .mdx, .txt).'
  // Link simbólico apontando para fora também não vale (compara os caminhos reais).
  if (!insideRoots(full, permitidas) || !insideRoots(caminhoReal(full), permitidas.map((p) => caminhoReal(expandHome(p)))))
    return 'Esse arquivo está fora das pastas do perfil e da conversa.'
  return undefined
}

/** Caminho real; para arquivo que ainda não existe, o real da pasta-mãe mais próxima que existe. */
function caminhoReal(p: string): string {
  const full = resolve(p)
  let dir = full
  const resto: string[] = []
  while (!existsSync(dir)) {
    const pai = resolve(dir, '..')
    if (pai === dir) return full
    resto.unshift(relative(pai, dir))
    dir = pai
  }
  try {
    return join(realpathSync(dir), ...resto)
  } catch {
    return full
  }
}

export interface ArquivoLido {
  caminho: string
  texto: string
  mtime: number
}

export function lerArquivo(full: string, permitidas: string[]): ArquivoLido {
  const p = problemaCaminho(full, permitidas)
  if (p) throw new ArquivoErro(403, p)
  let st
  try {
    st = statSync(full)
  } catch {
    throw new ArquivoErro(404, `Não achei ${full}.`)
  }
  if (!st.isFile()) throw new ArquivoErro(400, 'Isso não é um arquivo.')
  if (st.size > MAX_BYTES) throw new ArquivoErro(413, 'Arquivo grande demais para o editor (mais de 2 MB).')
  return { caminho: full, texto: readFileSync(full, 'utf8'), mtime: st.mtimeMs }
}

/**
 * Salva se ninguém mexeu desde `mtimeBase` (a versão que o Paulo abriu). Mudou no disco
 * (ex.: um worker escreveu): 409 com a versão nova, para a tela perguntar o que fazer.
 * `mtimeBase` ausente: só salva se o arquivo não existe (arquivo novo).
 */
export function salvarArquivo(full: string, texto: string, mtimeBase: number | undefined, permitidas: string[], forcar = false): { mtime: number } {
  const p = problemaCaminho(full, permitidas)
  if (p) throw new ArquivoErro(403, p)
  if (Buffer.byteLength(texto) > MAX_BYTES) throw new ArquivoErro(413, 'Texto grande demais (mais de 2 MB).')
  if (!forcar && existsSync(full)) {
    const atual = statSync(full).mtimeMs
    if (mtimeBase === undefined || Math.abs(atual - mtimeBase) > 1) throw new ArquivoErro(409, 'O arquivo mudou no disco depois que você abriu.')
  }
  writeFileSync(full, texto)
  return { mtime: statSync(full).mtimeMs }
}

/** Os .md da pasta (relativos), primeiro os da raiz e de docs/. Usa o git quando dá. */
export function listarMarkdown(cwd: string): string[] {
  let lista: string[] = []
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '--', '*.md', '*.markdown', '*.mdx'], {
      cwd,
      encoding: 'utf8',
      timeout: 5000,
      maxBuffer: 8 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    lista = out.split('\n').filter(Boolean)
  } catch {
    const walk = (dir: string, depth: number): void => {
      if (lista.length >= MAX_LISTA || depth > 6) return
      let entries
      try {
        entries = readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const e of entries) {
        if (e.name.startsWith('.') || PULAR.has(e.name)) continue
        const full = join(dir, e.name)
        if (e.isDirectory()) walk(full, depth + 1)
        else if (/\.(md|markdown|mdx)$/i.test(e.name)) lista.push(relative(cwd, full))
      }
    }
    walk(cwd, 0)
  }
  return ordenarMarkdown(lista).slice(0, MAX_LISTA)
}

/** Raiz primeiro, depois docs/ e specs, depois o resto; alfabético dentro de cada grupo. */
export function ordenarMarkdown(lista: string[]): string[] {
  const peso = (p: string): number => (!p.includes('/') ? 0 : /^(docs?|specs?)\//i.test(p) ? 1 : 2)
  return [...new Set(lista)].sort((a, b) => peso(a) - peso(b) || a.localeCompare(b))
}
