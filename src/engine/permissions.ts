// Modo "Perguntar só o arriscado" (SPEC seção 7): decide se um pedido de ferramenta do
// Claude roda direto ou pergunta ao Paulo. Na dúvida, pergunta.
//
// Roda direto:
//   - edições de arquivo dentro das pastas da conversa;
//   - ferramentas de leitura do Claude (Read, Glob, Grep, WebSearch, WebFetch…), dentro das pastas;
//   - Bash só com comandos de leitura e busca, git de leitura, testes, lint e build locais.
// Pergunta: todo o resto (git push/commit/merge/rebase/reset, rm, instalar pacotes, deploy,
// nuvem e banco, curl/wget com escrita, sudo, qualquer caminho fora das pastas…).
//
// Sem dependências do resto do motor, para os testes rodarem com `node --test`.
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'

export type Verdict = 'permitir' | 'perguntar'

export interface PermissionContext {
  /** Pasta onde a conversa roda. */
  cwd: string
  /** Outras pastas da frente que a conversa também usa. */
  extraDirs?: string[]
  /**
   * Pastas-raiz do perfil (~/projetos, ~/trabalho): ler e listar lá dentro roda direto (ex.: olhar
   * outro projeto para reaproveitar). Editar, testar e buildar continuam só nas pastas da conversa.
   */
  readDirs?: string[]
}

const READ_TOOLS = new Set([
  'Read',
  'Glob',
  'Grep',
  'LS',
  'NotebookRead',
  'WebSearch',
  'WebFetch',
  'TodoWrite',
  'TodoRead',
  'Task',
  'Agent',
  'ExitPlanMode',
  'BashOutput'
])
const EDIT_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit'])
/** Leitura sem caminho a conferir. */
const NO_PATH_TOOLS = new Set(['WebSearch', 'WebFetch', 'TodoWrite', 'TodoRead', 'Task', 'Agent', 'ExitPlanMode', 'BashOutput'])

const expandHome = (p: string): string => (p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p)

function inside(path: string, ctx: PermissionContext, base = ctx.cwd, read = false): boolean {
  if (path === '/dev/null') return true
  const target = resolve(base, expandHome(path))
  const dirs = [ctx.cwd, ...(ctx.extraDirs ?? []), ...(read ? (ctx.readDirs ?? []).map(expandHome) : [])]
  return dirs.some((dir) => {
    const rel = relative(resolve(dir), target)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
}

/** Decide um pedido de ferramenta. */
export function classify(toolName: string, input: Record<string, unknown>, ctx: PermissionContext): Verdict {
  if (toolName === 'Bash') return classifyBash(String(input.command ?? ''), ctx)
  if (EDIT_TOOLS.has(toolName)) {
    const path = String(input.file_path ?? input.notebook_path ?? '')
    return path && inside(path, ctx) ? 'permitir' : 'perguntar'
  }
  if (READ_TOOLS.has(toolName)) {
    if (NO_PATH_TOOLS.has(toolName)) return 'permitir'
    const path = input.file_path ?? input.path ?? input.notebook_path
    return typeof path !== 'string' || !path || inside(path, ctx, ctx.cwd, true) ? 'permitir' : 'perguntar'
  }
  return 'perguntar' // MCPs e ferramentas desconhecidas
}

// ---------- Bash ----------

/** Separa em comandos simples. Devolve null se houver algo que não dá para analisar com segurança. */
export function splitCommands(command: string): string[][] | null {
  // Substituição de comando, subshell e processos em segundo plano: pergunta.
  if (/\$\(|`|<\(|>\(/.test(command)) return null
  const tokens: string[] = []
  const out: string[][] = []
  let cur = ''
  let quote: '"' | "'" | null = null
  let hasToken = false
  const pushToken = (): void => {
    if (hasToken) tokens.push(cur)
    cur = ''
    hasToken = false
  }
  const pushCommand = (): void => {
    pushToken()
    if (tokens.length) out.push(tokens.splice(0))
  }
  for (let i = 0; i < command.length; i++) {
    const ch = command[i]
    if (quote) {
      if (ch === quote) quote = null
      else if (ch === '\\' && quote === '"' && i + 1 < command.length) cur += command[++i]
      else cur += ch
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
      hasToken = true
      continue
    }
    if (ch === '\\' && i + 1 < command.length) {
      if (command[i + 1] === '\n') i++
      else {
        cur += command[++i]
        hasToken = true
      }
      continue
    }
    if (ch === ' ' || ch === '\t') {
      pushToken()
      continue
    }
    if (ch === '\n' || ch === ';') {
      pushCommand()
      continue
    }
    if (ch === '&' || ch === '|') {
      // &&, ||, | separam comandos; & sozinho (segundo plano) também.
      if (command[i + 1] === ch) i++
      // 2>&1 e >&2 são redirecionamentos, não separadores.
      if (ch === '&' && (cur.endsWith('>') || command[i - 1] === '>')) {
        cur += '&'
        hasToken = true
        continue
      }
      pushCommand()
      continue
    }
    cur += ch
    hasToken = true
  }
  if (quote) return null
  pushCommand()
  return out
}

const READ_CMDS = new Set([
  'ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'wc', 'tree', 'pwd', 'echo', 'printf',
  'which', 'type', 'file', 'stat', 'du', 'df', 'sort', 'uniq', 'cut', 'tr', 'diff', 'cmp', 'basename', 'dirname',
  'realpath', 'readlink', 'date', 'true', 'false', 'jq', 'less', 'more', 'nl', 'column', 'fd', 'bat', 'test', '[',
  'whoami', 'uname', 'printenv', 'sed', 'awk', 'xargs', 'sw_vers', 'sysctl', 'hostname', 'id', 'arch', 'command'
])
/** Ferramentas conhecidas: só perguntar a versão ou a ajuda roda direto. */
const VERSION_TOOLS = new Set([
  'node', 'npm', 'npx', 'pnpm', 'yarn', 'bun', 'deno', 'python', 'python3', 'pip', 'pip3', 'claude', 'git', 'gh', 'brew',
  'go', 'cargo', 'rustc', 'php', 'composer', 'ruby', 'java', 'swift', 'xcodebuild', 'ffmpeg', 'docker', 'tsc', 'electron',
  'whisper-cli', 'whisper-server', 'sox', 'jq', 'rg', 'curl', 'aws', 'gcloud', 'kubectl', 'terraform', 'tofu', 'psql', 'mysql'
])
const VERSION_ARGS = new Set(['--version', '-v', '-V', 'version', '--help', '-h', 'help'])
/** brew só de leitura. */
const BREW_READ = new Set(['list', 'ls', 'info', 'search', '--prefix', '--cellar', '--version', 'leaves', 'deps', 'config', 'outdated'])
const GIT_READ = new Set([
  'status', 'log', 'diff', 'show', 'branch', 'blame', 'rev-parse', 'ls-files', 'describe', 'shortlog', 'reflog', 'grep', 'remote',
  'fetch', 'merge-tree', 'merge-base', 'cat-file', 'ls-tree', 'rev-list', 'for-each-ref', 'name-rev'
])
/** gh de leitura: subcomando -> ações permitidas. */
const GH_READ: Record<string, string[]> = {
  pr: ['view', 'list', 'diff', 'checks', 'status'],
  issue: ['view', 'list', 'status'],
  repo: ['view', 'list'],
  run: ['view', 'list'],
  release: ['view', 'list'],
  search: ['prs', 'issues', 'repos', 'code', 'commits']
}
const SCRIPT_OK = /^(test|tests|lint|build|typecheck|type-check|check|format:check|ci)([:-][\w:-]+)?$/

/** Argumento que parece caminho de arquivo (para conferir se fica dentro das pastas). */
const looksLikePath = (a: string): boolean => a.startsWith('/') || a.startsWith('~') || a === '..' || a.startsWith('../') || a.includes('/../')

/** Argumentos de um comando de leitura: caminhos só nas pastas da conversa ou nas raízes do perfil. */
function argsInside(args: string[], ctx: PermissionContext, base: string): boolean {
  for (const a of args) {
    // Variável num argumento de comando que lê arquivo: não dá para saber o caminho.
    if (a.includes('$')) return false
    const value = a.includes('=') && a.startsWith('-') ? a.slice(a.indexOf('=') + 1) : a
    if (looksLikePath(value) && !inside(value, ctx, base, true)) return false
  }
  return true
}

/**
 * Um comando simples (já sem redirecionamentos para /dev/null) é seguro?
 * own: a pasta atual é da conversa (testes e build só valem aí; nas raízes do perfil, só leitura).
 */
function safeSimple(argv: string[], ctx: PermissionContext, base: string, own = inside(base, ctx)): boolean {
  if (!argv.length) return true
  const [cmd, ...args] = argv
  const name = cmd.split('/').pop()!

  // "node -v", "claude --help": só a versão ou a ajuda de ferramentas conhecidas.
  if (cmd === name && VERSION_TOOLS.has(name) && args.length === 1 && VERSION_ARGS.has(args[0])) return true
  if (name === 'brew') return !!args[0] && BREW_READ.has(args[0]) && args.every((a) => !a.includes('/'))

  if (name === 'git') {
    // Opções globais como -C <pasta> mudam a pasta: só dentro das pastas da conversa.
    let i = 0
    while (args[i]?.startsWith('-')) {
      if (args[i] === '-C') {
        if (!args[i + 1] || !inside(args[i + 1], ctx, base, true)) return false
        i += 2
      } else if (args[i] === '--no-pager' || args[i].startsWith('--no-optional-locks')) i++
      else return false
    }
    const sub = args[i]
    const rest = args.slice(i + 1)
    if (!sub || !GIT_READ.has(sub)) return false
    if (sub === 'branch' && rest.some((a) => /^-(d|D|m|M|c|C|f)$|^--(delete|move|copy|force|set-upstream|unset-upstream|edit-description)/.test(a)))
      return false
    if (sub === 'branch' && rest.some((a) => !a.startsWith('-'))) return false // criar branch
    if (sub === 'remote' && rest.some((a) => !['-v', '--verbose', 'show', 'get-url'].includes(a) && !/^[\w.-]+$/.test(a)))
      return false
    if (sub === 'remote' && rest.some((a) => ['add', 'remove', 'rm', 'rename', 'set-url', 'prune', 'update'].includes(a))) return false
    if (sub === 'reflog' && rest.some((a) => ['expire', 'delete'].includes(a))) return false
    if (rest.some((a) => a === '--output' || a.startsWith('--output='))) return false
    if (sub === 'fetch' && rest.some((a) => /^--(prune|prune-tags|force|unshallow|refmap)/.test(a) || a === '-f' || a === '-p')) return false
    // Em git, $sha/$n e refspecs como pull/$n/head são revisões, não caminhos.
    return argsInside(rest.filter((a) => !a.includes('$') || looksLikePath(a)), ctx, base)
  }

  if (name === 'gh') return safeGh(args)
  if (name === 'curl' || name === 'wget') return safeDownload(name, args)

  if (!READ_CMDS.has(name)) return own && safeBuild(name, args, ctx, base)
  return safeRead(name, args, ctx, base, own)
}

/** Testes, lint e build locais (só nas pastas da conversa). */
function safeBuild(name: string, args: string[], ctx: PermissionContext, base: string): boolean {
  if (['npm', 'pnpm', 'yarn', 'bun'].includes(name)) {
    if (args[0] === 'test' || args[0] === 't') return true
    if (args[0] === 'run' || args[0] === 'run-script') return !!args[1] && SCRIPT_OK.test(args[1])
    if (name !== 'npm' && args[0] && SCRIPT_OK.test(args[0])) return true // yarn lint, pnpm build
    return false
  }
  if (name === 'npx' || name === 'pnpx') {
    const tool = args.find((a) => !a.startsWith('-'))
    return !!tool && ['tsc', 'vitest', 'jest', 'eslint', 'mocha', 'playwright', 'biome'].includes(tool) && !args.includes('--fix') && !args.includes('-u')
  }
  if (name === 'go') return ['test', 'vet', 'build'].includes(args[0])
  if (name === 'cargo') return ['test', 'check', 'build', 'clippy'].includes(args[0])
  if (name === 'php') return args[0] === 'artisan' && args[1] === 'test'
  if (['phpunit', 'pest', 'pytest', 'tsc', 'vitest', 'jest', 'eslint', 'ruff', 'mypy', 'phpstan'].includes(name))
    return !args.includes('--fix') && argsInside(args, ctx, base)
  if ((name === 'python' || name === 'python3') && args[0] === '-m')
    return ['pytest', 'unittest', 'mypy', 'ruff'].includes(args[1] ?? '') && args[2] !== '--fix'
  if (name === 'make') return args.length > 0 && args.every((a) => ['test', 'lint', 'build', 'check'].includes(a))
  if (name === 'mvn' || name === 'gradle' || name === 'gradlew') return args.length > 0 && args.every((a) => ['test', 'check', 'build', 'compile', 'verify', '-q'].includes(a))
  return false
}

/** curl e wget só lendo (sem mandar dados nem gravar arquivo). */
function safeDownload(name: string, args: string[]): boolean {
  if (name === 'curl') {
    for (let i = 0; i < args.length; i++) {
      const a = args[i]
      if (/^(-d|--data.*|-F|--form.*|-T|--upload-file|--json|-o|--output|-O|--remote-name.*)$/.test(a)) return false
      if (/^-[a-zA-Z]*[dFTOo]/.test(a) && !a.startsWith('--')) return false // -sd, -sO…
      if (a === '-X' || a === '--request') {
        if ((args[i + 1] ?? '').toUpperCase() !== 'GET' && (args[i + 1] ?? '').toUpperCase() !== 'HEAD') return false
      }
      if (/^-X(?!GET$|HEAD$)./.test(a) || /^--request=(?!GET$|HEAD$)/i.test(a)) return false
    }
    return true
  }
  if (name === 'wget') {
    // wget grava arquivo por padrão; só vale escrevendo na saída (-O -).
    const i = args.findIndex((a) => a === '-O' || a === '-qO' || a === '-qO-' || a === '-O-')
    if (i < 0) return false
    const to = args[i].endsWith('-') ? '-' : args[i + 1]
    return to === '-' && !args.some((a) => /^--(post|method|body)/.test(a))
  }
  return false
}

/** Comandos de leitura e busca. */
function safeRead(name: string, args: string[], ctx: PermissionContext, base: string, own: boolean): boolean {
  // echo e printf não leem arquivo: $VAR é só texto (gravar em arquivo já foi barrado nos redirecionamentos).
  if (name === 'echo' || name === 'printf') return true
  if (name === 'command') return ['-v', '-V'].includes(args[0] ?? '') && args.length > 1
  if (name === 'sysctl') return args.every((a) => (a === '-n' || a === '-a' || !a.startsWith('-')) && !a.includes('='))
  if (name === 'hostname') return args.length === 0 || (args.length === 1 && args[0] === '-s')
  if (name === 'find' && args.some((a) => ['-delete', '-exec', '-execdir', '-ok', '-okdir', '-fprint', '-fprintf', '-fls'].includes(a))) return false
  if (name === 'sed' && args.some((a) => a === '-i' || a.startsWith('-i') || a === '--in-place' || /^-[a-zA-Z]*i/.test(a))) return false
  if (name === 'sed' && args.some((a) => /(^|;)\s*w\s/.test(a) || /\/w\s/.test(a))) return false
  if (name === 'awk' && args.some((a) => /system\s*\(|print[^;]*>|\|\s*"/.test(a))) return false
  if (name === 'xargs') {
    const inner = args.filter((a) => !a.startsWith('-'))
    return inner.length > 0 && safeSimple(inner, ctx, base, own)
  }
  if (name === 'printenv') return args.length === 0
  if (name === 'sort' && args.some((a) => a === '-o' || a.startsWith('--output'))) return false
  if (name === 'tree' && args.some((a) => a === '-o')) return false
  return argsInside(args, ctx, base)
}

/** gh só de leitura: pr/issue view|list|diff|checks e gh api sem escrita (GET, ou graphql com query). */
function safeGh(args: string[]): boolean {
  const [sub, action] = args
  if (sub === 'api') {
    const rest = args.slice(1)
    let method = ''
    let endpoint = ''
    let hasFields = false
    const values: string[] = []
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]
      if (a === '-X' || a === '--method') method = (rest[++i] ?? '').toUpperCase()
      else if (/^-X./.test(a)) method = a.slice(2).toUpperCase()
      else if (a.startsWith('--method=')) method = a.slice(9).toUpperCase()
      else if (['-f', '-F', '--field', '--raw-field'].includes(a)) {
        hasFields = true
        values.push(rest[++i] ?? '')
      } else if (/^--(field|raw-field)=/.test(a)) {
        hasFields = true
        values.push(a.slice(a.indexOf('=') + 1))
      } else if (a === '--input') return false
      else if (['-H', '--header', '-q', '--jq', '-t', '--template', '--hostname', '--cache'].includes(a)) i++
      else if (!a.startsWith('-') && !endpoint) endpoint = a
    }
    if (endpoint === 'graphql') {
      // GraphQL sempre vai por POST: vale se nenhum campo for mutation.
      return (!method || method === 'POST') && values.every((v) => !/\bmutation\b/i.test(v))
    }
    if (method && method !== 'GET' && method !== 'HEAD') return false
    // Com -f/-F e sem -X GET, o gh manda POST.
    return !hasFields || method === 'GET'
  }
  if (sub === 'auth') return action === 'status'
  return !!GH_READ[sub]?.includes(action)
}

/** Tira os redirecionamentos; devolve null se algum escreve em arquivo. */
function stripRedirects(argv: string[], ctx: PermissionContext, base: string): string[] | null {
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    const m = /^(\d*)(>>?|<)(&?)(.*)$/.exec(a)
    if (!m) {
      out.push(a)
      continue
    }
    const [, , op, amp, rest] = m
    const target = rest || argv[++i] || ''
    if (amp) continue // 2>&1, >&2
    if (op === '<') {
      if (!inside(target, ctx, base)) return null
      continue
    }
    if (target !== '/dev/null') return null // escrever em arquivo: pergunta
  }
  return out
}

export function classifyBash(command: string, ctx: PermissionContext): Verdict {
  if (!command.trim()) return 'perguntar'
  const commands = splitCommands(command)
  if (!commands) return 'perguntar'
  let base = ctx.cwd
  for (const raw of commands) {
    const argv = stripRedirects(raw, ctx, base)
    if (!argv) return 'perguntar'
    // Estruturas do shell: for/while/if valem se cada comando de dentro for seguro.
    if (argv[0] === 'for') {
      // for VAR in a b c  (a lista é só texto; o corpo vem depois do do)
      if (argv[2] !== 'in' || !/^[A-Za-z_]\w*$/.test(argv[1] ?? '')) return 'perguntar'
      continue
    }
    while (['do', 'then', 'else', 'if', 'while', 'until', '!'].includes(argv[0])) argv.shift()
    if (argv.length === 1 && ['done', 'fi'].includes(argv[0])) continue
    // Variáveis na frente (FOO=1 npm test).
    while (argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[0])) argv.shift()
    if (!argv.length) continue
    if (argv[0] === 'cd') {
      const to = argv[1] ?? '~'
      if (!inside(to, ctx, base, true)) return 'perguntar'
      base = resolve(base, expandHome(to))
      continue
    }
    if (!safeSimple(argv, ctx, base)) return 'perguntar'
  }
  return 'permitir'
}
