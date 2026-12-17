// Pastas de trabalho (SPEC seção 5): a primeira conversa que pega uma pasta é dona da pasta
// original até ser encerrada; quem chega depois na mesma pasta ganha uma cópia isolada
// (git worktree) criada sozinha. As cópias moram na pasta de dados do app, nunca no repositório.
//
// Sem dependências do resto do motor, para os testes rodarem com `node --test`.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, realpathSync, rmdirSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

/** Cópia isolada de uma pasta, presa a uma conversa. */
export interface Copy {
  /** Pasta original (o repositório que estava ocupado). */
  original: string
  /** Onde a cópia mora (dentro da pasta de dados do app). */
  path: string
  branch: string
  /** Commit de onde a cópia saiu: o que veio depois dele é trabalho desta conversa. */
  base: string
}

const git = (cwd: string, args: string[]): string =>
  execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }).trim()

const real = (p: string): string => {
  try {
    return realpathSync(p)
  } catch {
    return resolve(p)
  }
}

/** A pasta é a raiz de um repositório git (com pelo menos um commit)? */
export function isRepoRoot(dir: string): boolean {
  try {
    if (real(git(dir, ['rev-parse', '--show-toplevel'])) !== real(dir)) return false
    git(dir, ['rev-parse', '--verify', 'HEAD'])
    return true
  } catch {
    return false
  }
}

const slug = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'conversa'

/** Cria a cópia isolada: uma worktree numa branch nova, saindo do HEAD da pasta original (ou da branch `from`). */
export function createCopy(original: string, copiesRoot: string, conversationId: string, title: string, from?: string): Copy {
  const base = git(original, ['rev-parse', from && branchExists(original, from) ? `refs/heads/${from}` : 'HEAD'])
  const dir = join(copiesRoot, conversationId)
  mkdirSync(dir, { recursive: true })
  const path = join(dir, basename(original))
  let branch = `paulooza/${slug(title)}-${conversationId}`
  for (let n = 2; branchExists(original, branch); n++) branch = `paulooza/${slug(title)}-${conversationId}-${n}`
  git(original, ['worktree', 'add', '-b', branch, path, base])
  return { original, path, branch, base }
}

function branchExists(repo: string, branch: string): boolean {
  try {
    git(repo, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`])
    return true
  } catch {
    return false
  }
}

/** Commits da cópia que a base ainda não tem (fato do Painel: "fez commit"). */
export function commitsAhead(copy: Copy): number {
  try {
    return Number(git(copy.path, ['rev-list', '--count', `${copy.base}..HEAD`])) || 0
  } catch {
    return 0
  }
}

/** Commits da cópia que não estão em nenhum remoto. */
function unpushed(copy: Copy): number {
  try {
    return Number(git(copy.path, ['rev-list', '--count', `${copy.base}..HEAD`, '--not', '--remotes'])) || 0
  } catch {
    return 0
  }
}

/** O que se perderia apagando a cópia: mudanças não commitadas e commits não enviados. */
export function copyRisks(copy: Copy): string[] {
  if (!existsSync(copy.path)) return []
  const out: string[] = []
  const name = basename(copy.original)
  try {
    const dirty = git(copy.path, ['status', '--porcelain']).split('\n').filter(Boolean).length
    if (dirty) out.push(`${name}: ${dirty} ${dirty === 1 ? 'arquivo com mudança não commitada' : 'arquivos com mudanças não commitadas'}`)
  } catch {
    /* a cópia não é mais um repositório: nada a conferir */
  }
  const n = unpushed(copy)
  if (n) out.push(`${name}: ${n} ${n === 1 ? 'commit não enviado' : 'commits não enviados'} na branch ${copy.branch}`)
  return out
}

/**
 * Apaga a cópia. A branch local só é apagada se não tiver commits fora dos remotos
 * (já enviada, ou sem commits novos); senão fica no repositório e o resultado avisa.
 */
export function removeCopy(copy: Copy): { branchKept: boolean } {
  const keep = existsSync(copy.path) && unpushed(copy) > 0
  try {
    git(copy.original, ['worktree', 'remove', '--force', copy.path])
  } catch {
    rmSync(copy.path, { recursive: true, force: true })
    try {
      git(copy.original, ['worktree', 'prune'])
    } catch {
      /* o repositório original sumiu */
    }
  }
  try {
    rmdirSync(resolve(copy.path, '..')) // a pasta da conversa, se ficou vazia
  } catch {
    /* ainda tem outra cópia desta conversa */
  }
  if (!keep) {
    try {
      git(copy.original, ['branch', '-D', copy.branch])
    } catch {
      /* já não existe */
    }
  }
  return { branchKept: keep }
}

// ---------- quem é dona de cada pasta ----------

export interface ClaimInput {
  /** pasta original (caminho completo) -> id da conversa dona. */
  owners: Record<string, string>
  conversationId: string
  title: string
  /** Pastas escolhidas para a conversa (caminhos completos, já existentes). */
  pastas: string[]
  copiesRoot: string
  /** A dona ainda segura a pasta? (existe e não foi encerrada) Devolve o título dela, ou undefined. */
  activeOwner: (conversationId: string) => string | undefined
  /** Worker de card do Painel: sempre ganha cópia (num repositório), saindo desta branch se ela existir. */
  alwaysCopyFrom?: string | true
}

export interface ClaimResult {
  /** Onde a conversa vai rodar: a original ou a cópia, na mesma ordem das pastas. */
  paths: string[]
  copies: Copy[]
  notices: string[]
}

/** Decide, pasta por pasta, se a conversa fica com a original ou ganha uma cópia isolada. */
export function claimFolders(input: ClaimInput): ClaimResult {
  const out: ClaimResult = { paths: [], copies: [], notices: [] }
  for (const pasta of input.pastas) {
    const key = resolve(pasta)
    const ownerId = input.owners[key]
    const ownerTitle = ownerId && ownerId !== input.conversationId ? input.activeOwner(ownerId) : undefined
    if (input.alwaysCopyFrom && isRepoRoot(pasta)) {
      try {
        const from = input.alwaysCopyFrom === true ? undefined : input.alwaysCopyFrom
        const copy = createCopy(pasta, input.copiesRoot, input.conversationId, input.title, from)
        out.copies.push(copy)
        out.paths.push(copy.path)
        continue
      } catch (e) {
        const why = e instanceof Error ? e.message.split('\n')[0] : String(e)
        out.notices.push(`Não consegui criar a cópia isolada de ${basename(pasta)} (${why}).`)
      }
    }
    if (!ownerTitle) {
      input.owners[key] = input.conversationId
      out.paths.push(pasta)
      continue
    }
    const name = basename(pasta)
    if (!isRepoRoot(pasta)) {
      out.notices.push(
        `${name} está ocupada pela conversa "${ownerTitle}", mas não é um repositório git: não dá para criar uma cópia isolada, então esta conversa usa a mesma pasta.`
      )
      out.paths.push(pasta)
      continue
    }
    try {
      const copy = createCopy(pasta, input.copiesRoot, input.conversationId, input.title)
      out.copies.push(copy)
      out.paths.push(copy.path)
      out.notices.push(`${name} está ocupada pela conversa "${ownerTitle}"; criei uma cópia para esta (branch ${copy.branch}).`)
    } catch (e) {
      const why = e instanceof Error ? e.message.split('\n')[0] : String(e)
      out.notices.push(`${name} está ocupada pela conversa "${ownerTitle}" e não consegui criar uma cópia (${why}); esta conversa usa a mesma pasta.`)
      out.paths.push(pasta)
    }
  }
  return out
}

/** Libera as pastas originais que a conversa segurava. */
export function releaseFolders(owners: Record<string, string>, conversationId: string): void {
  for (const [k, v] of Object.entries(owners)) if (v === conversationId) delete owners[k]
}

// ---------- juntar o trabalho do worker de um card (SPEC 17b, item 2a) ----------

export type MergeResult = { ok: true; detalhe: string } | { conflito: true; arquivos: string[] } | { erro: string }

/** Onde a branch está aberta (worktree), se estiver. */
function checkedOutAt(repo: string, branch: string): string | undefined {
  const out = git(repo, ['worktree', 'list', '--porcelain'])
  let path: string | undefined
  for (const line of out.split('\n')) {
    if (line.startsWith('worktree ')) path = line.slice(9)
    else if (line === `branch refs/heads/${branch}` && path) return path
  }
  return undefined
}

/**
 * Junta a branch da cópia na `base` (merge local, sem push). Antes, o que ficou sem commit na
 * cópia vira um commit. Com conflito: aborta o merge e devolve os arquivos; nada muda na base.
 * Se a base estiver aberta numa pasta (ex.: a original), o merge roda lá; senão, numa worktree
 * temporária que some no fim.
 */
export function mergeCopy(copy: Copy, base: string, message: string): MergeResult {
  if (!existsSync(copy.path)) return { erro: `A cópia ${copy.path} não existe mais.` }
  try {
    if (git(copy.path, ['status', '--porcelain'])) {
      git(copy.path, ['add', '-A'])
      git(copy.path, ['commit', '-q', '-m', message])
    }
  } catch (e) {
    return { erro: `Não consegui fazer commit do que ficou na cópia (${e instanceof Error ? e.message.split('\n')[0] : String(e)}).` }
  }
  if (!branchExists(copy.original, base)) return { erro: `A branch ${base} não existe em ${basename(copy.original)}.` }
  const novos = Number(git(copy.original, ['rev-list', '--count', `refs/heads/${base}..refs/heads/${copy.branch}`])) || 0
  if (!novos) return { ok: true, detalhe: `Nada novo para juntar na ${base}.` }
  let dir = checkedOutAt(copy.original, base)
  let temp: string | undefined
  if (!dir) {
    temp = `${copy.path}-merge`
    try {
      git(copy.original, ['worktree', 'add', '-q', temp, base])
    } catch (e) {
      return { erro: `Não consegui abrir a ${base} para juntar (${e instanceof Error ? e.message.split('\n')[0] : String(e)}).` }
    }
    dir = temp
  }
  try {
    try {
      git(dir, ['merge', '--no-ff', '-q', '-m', `${message} (${copy.branch})`, copy.branch])
      return { ok: true, detalhe: `${novos} ${novos === 1 ? 'commit juntado' : 'commits juntados'} na ${base} (sem push).` }
    } catch (e) {
      let arquivos: string[] = []
      try {
        arquivos = git(dir, ['diff', '--name-only', '--diff-filter=U']).split('\n').filter(Boolean)
      } catch {
        /* sem lista */
      }
      try {
        git(dir, ['merge', '--abort'])
      } catch {
        /* não chegou a começar o merge */
      }
      if (arquivos.length) return { conflito: true, arquivos }
      const why = e instanceof Error ? e.message.split('\n').filter(Boolean).slice(-1)[0] : String(e)
      return { erro: `O merge na ${base} não rodou (${why}).` }
    }
  } finally {
    if (temp) {
      try {
        git(copy.original, ['worktree', 'remove', '--force', temp])
      } catch {
        rmSync(temp, { recursive: true, force: true })
      }
    }
  }
}

/** Apaga a branch da cópia depois do merge, só se ela já estiver inteira dentro da `base`. */
export function deleteMergedBranch(copy: Copy, base: string): boolean {
  try {
    git(copy.original, ['merge-base', '--is-ancestor', `refs/heads/${copy.branch}`, `refs/heads/${base}`])
  } catch {
    return false // não está juntada (ou uma das branches não existe)
  }
  try {
    git(copy.original, ['branch', '-D', copy.branch])
    return true
  } catch {
    return false
  }
}
