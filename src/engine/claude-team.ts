// Destino "Time" das skills (SPEC seção 17): um repositório de skills do time no GitHub
// ("dono/nome"), configurado no perfil. O app mantém uma cópia local só dele
// (<dados>/time/<dono>-<nome>), nunca a pasta de trabalho do usuário.
// Fluxo: branch nova a partir da principal → escreve a skill (e o catalog.json) → commit local →
// a tela mostra o diff → push só quando o Paulo confirma. Descartar volta a cópia para a principal.
import { execFile, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { TimeDraft } from '../renderer/src/api/types.ts'
import { copyDir, renderItem, slug, type ItemContent } from './claude-files.ts'

const BRANCH_PREFIX = 'paulooza/'

function git(cwd: string, args: string[], timeout = 120_000): Promise<string> {
  return new Promise((done, fail) => {
    execFile('git', args, { cwd, timeout, maxBuffer: 32 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout, stderr) => {
      if (err) fail(new Error(String(stderr || err.message).trim().split('\n').slice(-3).join(' ')))
      else done(String(stdout))
    })
  })
}

/** "dono/nome" de um repositório do GitHub (aceita também a URL https ou ssh). */
export function parseTeamRepo(value: string): string | null {
  const m = value.trim().match(/^(?:https:\/\/github\.com\/|git@github\.com:)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/)
  return m ? `${m[1]}/${m[2]}` : null
}

/** Cópia local antiga (antes do repositório ser configurável): pasta fixa `time/skills_jcpm`. */
const LEGACY_DIR = 'skills_jcpm'

/** Repositório da cópia local antiga, se existir (migração: vira a configuração do perfil). */
export function legacyTeamRepo(dataDir: string): string | null {
  const dir = join(dataDir, 'time', LEGACY_DIR)
  if (!existsSync(join(dir, '.git'))) return null
  try {
    return parseTeamRepo(execFileSync('git', ['config', '--get', 'remote.origin.url'], { cwd: dir, encoding: 'utf8' }))
  } catch {
    return null
  }
}

export class TeamRepo {
  readonly dir: string
  readonly repo: string
  private remote: string
  constructor(dataDir: string, repo: string, remote = process.env.PAULOOZA_TIME_REMOTE || `git@github.com:${repo}.git`) {
    this.repo = repo
    this.dir = join(dataDir, 'time', repo.replace('/', '-'))
    this.remote = remote
    const legacy = join(dataDir, 'time', LEGACY_DIR)
    if (!existsSync(this.dir) && legacyTeamRepo(dataDir) === repo) renameSync(legacy, this.dir)
  }

  private async ensureClone(): Promise<void> {
    if (existsSync(join(this.dir, '.git'))) return
    mkdirSync(dirname(this.dir), { recursive: true })
    try {
      await git(dirname(this.dir), ['clone', this.remote, this.dir], 300_000)
    } catch (e) {
      throw new Error(`Não consegui baixar o repositório do time (${this.repo}): ${e instanceof Error ? e.message : e}`)
    }
  }

  private async mainBranch(): Promise<string> {
    try {
      return (await git(this.dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim().replace(/^origin\//, '')
    } catch {
      return 'main'
    }
  }

  private async current(): Promise<string> {
    return (await git(this.dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
  }

  /** Há um envio preparado (branch do app com commits ou mudanças ainda não enviadas)? Não faz commit. */
  async draft(): Promise<TimeDraft | null> {
    if (!existsSync(join(this.dir, '.git'))) return null
    const branch = await this.current()
    if (!branch.startsWith(BRANCH_PREFIX)) return null
    const status = await this.status()
    const main = await this.mainBranch()
    const ahead = Number((await git(this.dir, ['rev-list', '--count', `origin/${main}..HEAD`])).trim())
    if (!ahead && !status.length) return null
    // Arquivos novos entram no diff sem ir para o commit ainda.
    if (status.some((l) => l.startsWith('??'))) await git(this.dir, ['add', '-A', '-N'])
    const arquivos = (await git(this.dir, ['diff', '--name-only', `origin/${main}`])).trim().split('\n').filter(Boolean)
    const diff = await git(this.dir, ['diff', '--no-color', `origin/${main}`])
    const feitos = ahead ? (await git(this.dir, ['log', '--format=%s', `origin/${main}..HEAD`])).trim().split('\n').reverse() : []
    const mensagem = [...feitos, ...(status.length ? [proposeMessage(status)] : [])].join('\n')
    return { branch, mensagem, arquivos, diff: diff.length > 400_000 ? `${diff.slice(0, 400_000)}\n… (diff cortado)` : diff }
  }

  private async status(): Promise<string[]> {
    return (await git(this.dir, ['status', '--porcelain', '--untracked-files=all'])).split('\n').filter(Boolean)
  }

  /**
   * Deixa a cópia pronta para receber uma skill: atualiza da principal e abre uma branch do app.
   * Se já houver um envio preparado, continua nele (vai tudo junto).
   */
  async open(nome: string): Promise<string> {
    await this.ensureClone()
    const branch = await this.current()
    if (branch.startsWith(BRANCH_PREFIX)) return this.dir
    await git(this.dir, ['fetch', 'origin', '--prune'])
    const main = await this.mainBranch()
    const stamp = new Date().toISOString().slice(0, 10)
    await git(this.dir, ['checkout', '-B', `${BRANCH_PREFIX}skill-${slug(nome) || 'nova'}-${stamp}`, `origin/${main}`])
    return this.dir
  }

  /** Escreve (ou atualiza) a skill no repositório, registra no catalog.json e na lista do skills/README.md. */
  writeSkill(c: ItemContent, from?: string): string {
    const s = slug(c.nome)
    const dest = join(this.dir, 'skills', s)
    if (from) copyDir(from, dest)
    else {
      mkdirSync(dest, { recursive: true })
      writeFileSync(join(dest, 'SKILL.md'), renderItem({ ...c, kind: 'skill' }))
    }
    this.register(s, c.nome, c.descricao)
    return dest
  }

  /** catalog.json ({ skills: [{ name, title, description, credentials, tools }] }) e "Skills atuais" no skills/README.md. */
  register(name: string, title: string, description: string): void {
    const catalogPath = join(this.dir, 'catalog.json')
    if (existsSync(catalogPath)) {
      const raw = readFileSync(catalogPath, 'utf8')
      const next = addToCatalog(raw, { name, title, description, credentials: [], tools: [] })
      if (next !== raw) writeFileSync(catalogPath, next)
    }
    const readme = join(this.dir, 'skills', 'README.md')
    if (existsSync(readme)) {
      const text = readFileSync(readme, 'utf8')
      const next = text.replace(/^(Skills atuais: )(.*?)( \(|$)/m, (all, a: string, names: string, b: string) =>
        names.includes(`\`${name}\``) ? all : `${a}${names}, \`${name}\`${b}`
      )
      if (next !== text) writeFileSync(readme, next)
    }
  }

  /** Commit local do que mudou (nada vai para o GitHub aqui). */
  async commitPending(): Promise<void> {
    const status = await this.status()
    if (!status.length) return
    await git(this.dir, ['add', '-A'])
    await git(this.dir, ['commit', '-m', proposeMessage(status)])
  }

  /** Push da branch preparada. Só a tela chama, depois da confirmação do Paulo. */
  async push(branch: string): Promise<{ url: string }> {
    const atual = await this.current()
    if (atual !== branch || !branch.startsWith(BRANCH_PREFIX)) throw new Error('O envio preparado mudou; abra a tela de novo.')
    await this.commitPending()
    await git(this.dir, ['push', '-u', 'origin', branch], 300_000)
    const main = await this.mainBranch()
    await git(this.dir, ['checkout', '--detach', `origin/${main}`])
    return { url: `https://github.com/${this.repo}/compare/${main}...${encodeURIComponent(branch)}?expand=1` }
  }

  /** Joga fora o envio preparado (nada foi enviado). */
  async discard(): Promise<void> {
    if (!existsSync(join(this.dir, '.git'))) return
    const branch = await this.current()
    await git(this.dir, ['reset', '--hard'])
    await git(this.dir, ['clean', '-fd'])
    const main = await this.mainBranch()
    await git(this.dir, ['checkout', '--detach', `origin/${main}`])
    if (branch.startsWith(BRANCH_PREFIX)) await git(this.dir, ['branch', '-D', branch])
  }
}

/** Mensagem de commit no padrão do repositório (Conventional Commits em português). */
export function proposeMessage(status: string[]): string {
  const novas = new Set<string>()
  const alteradas = new Set<string>()
  for (const line of status) {
    const m = /^(..)\s+skills\/([^/]+)\//.exec(line)
    if (!m) continue
    ;(m[1].includes('?') || m[1].includes('A') ? novas : alteradas).add(m[2])
  }
  for (const n of novas) alteradas.delete(n)
  return novas.size
    ? `feat(skills): adiciona ${[...novas].join(', ')}`
    : alteradas.size
      ? `feat(skills): atualiza ${[...alteradas].join(', ')}`
      : 'chore(skills): atualiza o catálogo'
}

/**
 * Acrescenta a skill no array "skills" do catalog.json sem reformatar o resto do arquivo
 * (o diff mostra só a entrada nova). Se já existe uma skill com esse nome, não mexe.
 */
export function addToCatalog(raw: string, entry: { name: string; title: string; description: string; credentials: string[]; tools: string[] }): string {
  const catalog = JSON.parse(raw) as { skills?: { name: string }[] }
  if (catalog.skills?.some((x) => x.name === entry.name)) return raw
  const key = /"skills"\s*:\s*\[/.exec(raw)
  if (!key) {
    catalog.skills = [...(catalog.skills ?? []), entry]
    return `${JSON.stringify(catalog, null, 2)}\n`
  }
  // Acha o "]" que fecha o array (fora de strings).
  let depth = 0
  let inStr = false
  let end = -1
  for (let i = key.index + key[0].length - 1; i < raw.length; i++) {
    const ch = raw[i]
    if (inStr) {
      if (ch === '\\') i++
      else if (ch === '"') inStr = false
      continue
    }
    if (ch === '"') inStr = true
    else if (ch === '[' || ch === '{') depth++
    else if (ch === ']' || ch === '}') {
      depth--
      if (depth === 0) {
        end = i
        break
      }
    }
  }
  if (end < 0) throw new Error('catalog.json com formato inesperado')
  const before = raw.slice(0, end).replace(/\s*$/, '')
  const closingIndent = /\n([ \t]*)$/.exec(raw.slice(0, end))?.[1] ?? '  '
  const itemIndent = /\n([ \t]*)\{[^\n]*$/m.exec(raw.slice(key.index, end))?.[1] ?? `${closingIndent}  `
  const fieldIndent = `${itemIndent}  `
  const lines = Object.entries(entry).map(([k, v]) => `${fieldIndent}${JSON.stringify(k)}: ${JSON.stringify(v)}`)
  const block = `${itemIndent}{\n${lines.join(',\n')}\n${itemIndent}}`
  const empty = before.endsWith('[')
  return `${before}${empty ? '' : ','}\n${block}\n${closingIndent}${raw.slice(end)}`
}
