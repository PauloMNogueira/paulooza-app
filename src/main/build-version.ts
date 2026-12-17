// Versão do app a partir da tag git (formato vX.Y.Z), lida no build (electron.vite.config.ts).
//   git describe --tags → v0.11.0 (na tag) ou v0.11.0-3-gabc123 (3 commits depois da tag)
//   sem tag             → dev-<hash curto>
import { execFileSync } from 'node:child_process'

export interface BuildVersion {
  /** O que a tela mostra: v0.11.0, v0.11.0-3-gabc123 ou dev-abc1234. */
  versao: string
  /** Versão semântica para o Info.plist (CFBundleShortVersionString), quando há tag. */
  semver?: string
}

/** Interpreta a saída do git describe (ou o hash curto, quando não há tag). */
export function parseDescribe(describe: string | undefined, hash: string | undefined): BuildVersion {
  const d = (describe ?? '').trim()
  const m = /^v(\d+)\.(\d+)\.(\d+)(?:-(\d+)-g([0-9a-f]+))?$/.exec(d)
  if (m) return { versao: d, semver: `${m[1]}.${m[2]}.${m[3]}` }
  const h = (hash ?? '').trim()
  return { versao: h ? `dev-${h}` : 'dev' }
}

const git = (cwd: string, args: string[]): string | undefined => {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return undefined
  }
}

export function readBuildVersion(cwd = process.cwd()): BuildVersion {
  return parseDescribe(git(cwd, ['describe', '--tags', '--match', 'v[0-9]*']), git(cwd, ['rev-parse', '--short', 'HEAD']))
}

/** "07/12/2026 00:15" (horário local do build). */
export function buildDateLabel(d = new Date()): string {
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`
}
