// Regras "Permitir sempre" para comandos (Bash).
//
// Antes, o app guardava o comando inteiro, letra por letra, e a regra nunca valia de novo
// (cada comando do Claude é diferente). Agora cada comando simples vira um prefixo:
//   cd ~/projetos/x && npm run build 2>&1 | tail -5   ->   "npm run build:*" e "tail:*"
// e um comando novo é liberado quando TODOS os comandos simples dele batem com alguma regra
// (o "cd" não conta). Assim "git log:*" não libera "git log; rm -rf ~".
//
// Sem dependências do resto do motor, para os testes rodarem com `node --test`.
import { splitCommands } from './permissions.ts'

export interface AllowRule {
  tool: string
  /** Só para Bash: prefixo do comando (terminado em ":*") ou comando exato. */
  content?: string
}

/** Comandos em que um prefixo liberaria demais: a regra guarda o comando exato. */
const EXACT_ONLY = new Set([
  'rm', 'rmdir', 'sudo', 'su', 'doas', 'dd', 'mkfs', 'diskutil', 'shutdown', 'reboot', 'halt', 'kill', 'killall', 'pkill',
  'eval', 'exec', 'source', '.', 'sh', 'bash', 'zsh', 'ssh', 'scp', 'rsync', 'chmod', 'chown', 'launchctl', 'osascript', 'crontab'
])

/** Comandos sem subcomando: a segunda palavra é argumento ("echo ok" vira "echo:*"). */
const PLAIN = new Set([
  'ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'rg', 'find', 'fd', 'wc', 'tree', 'pwd', 'echo', 'printf', 'which', 'type',
  'file', 'stat', 'du', 'df', 'sort', 'uniq', 'cut', 'tr', 'diff', 'sed', 'awk', 'xargs', 'jq', 'test', '[', 'mkdir', 'touch',
  'cp', 'mv', 'ln', 'sleep', 'say', 'afplay', 'open', 'node', 'python', 'python3', 'ruby', 'perl', 'deno', 'tsx', 'ts-node',
  'sips', 'screencapture', 'pgrep', 'ps', 'tee', 'basename', 'dirname', 'realpath', 'readlink', 'date', 'env', 'time', 'mdfind'
])

/** Comandos que rodam scripts do projeto: a regra inclui o nome do script ("npm run build:*"). */
const RUNNERS = new Set(['npm', 'pnpm', 'yarn', 'bun'])

const SHELL_WORDS = new Set(['do', 'then', 'else', 'if', 'while', 'until', '!', 'done', 'fi', 'elif'])

/** Tira o corpo dos heredocs (cat <<'EOF' … EOF): é a entrada do comando, não outro comando. */
export function stripHeredocs(command: string): string {
  const lines = command.split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    out.push(line)
    const ends: Array<{ word: string; tabs: boolean }> = []
    const re = /<<(-?)\s*(['"]?)([A-Za-z_][\w-]*)\2/g
    let m: RegExpExecArray | null
    while ((m = re.exec(line))) ends.push({ word: m[3], tabs: m[1] === '-' })
    for (const end of ends) {
      while (i + 1 < lines.length) {
        const body = lines[++i]
        if ((end.tabs ? body.replace(/^\t+/, '') : body) === end.word) break
      }
    }
  }
  return out.join('\n')
}

/** Tira redirecionamentos (2>&1, >/dev/null, > arquivo) de um comando simples. */
function withoutRedirects(argv: string[]): string[] {
  const out: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const m = /^(\d*)(>>?|<<?<?|&>)(&?)(.*)$/.exec(argv[i])
    if (!m) {
      out.push(argv[i])
      continue
    }
    if (!m[4] && !m[3]) i++ // "> arquivo": o alvo vem no próximo token
  }
  return out
}

/**
 * Os comandos simples que precisam de regra, já sem cd, variáveis na frente, palavras do
 * shell e redirecionamentos. null = não dá para analisar com segurança ($(…), crases…).
 */
export function ruleCommands(command: string): string[][] | null {
  const split = splitCommands(stripHeredocs(command))
  if (!split) return null
  const out: string[][] = []
  for (const raw of split) {
    let argv = withoutRedirects(raw)
    if (argv[0] === 'for') continue // "for x in a b c": a lista é só texto; o corpo vem depois
    while (argv.length && SHELL_WORDS.has(argv[0])) argv = argv.slice(1)
    while (argv.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(argv[0])) argv = argv.slice(1)
    // Agrupamentos { …; } e ( … ): vale o que está dentro.
    argv = argv.filter((a) => a !== '{' && a !== '}' && a !== '(' && a !== ')')
    if (argv[0]?.startsWith('(')) argv = [argv[0].slice(1), ...argv.slice(1)].filter(Boolean)
    if (argv.at(-1)?.endsWith(')') && !argv.at(-1)!.includes('(')) argv = [...argv.slice(0, -1), argv.at(-1)!.slice(0, -1)].filter(Boolean)
    if (!argv.length || argv[0] === 'cd' || argv[0] === 'pushd' || argv[0] === 'popd') continue
    out.push(argv)
  }
  return out
}

/** Palavra que parece subcomando (run, install, commit…), não arquivo, caminho ou opção. */
const isWord = (a: string | undefined): a is string => !!a && /^[a-z][a-z0-9-]*$/.test(a)

/** A regra que "Permitir sempre" guarda para um comando simples. */
export function ruleForArgv(argv: string[]): string {
  const name = argv[0]
  if (EXACT_ONLY.has(name.split('/').pop()!)) return argv.join(' ')
  const words = [name]
  if (!PLAIN.has(name.split('/').pop()!) && isWord(argv[1])) {
    words.push(argv[1])
    if (RUNNERS.has(name) && ['run', 'run-script'].includes(argv[1]) && argv[2] && /^[\w:.-]+$/.test(argv[2])) words.push(argv[2])
  }
  return `${words.join(' ')}:*`
}

/** As regras de "Permitir sempre" para um comando (uma por comando simples, sem repetir). */
export function rulesForCommand(command: string): AllowRule[] {
  const cmds = ruleCommands(command)
  // Não dá para analisar (ou só tem cd): guarda o comando exato, como antes.
  if (!cmds?.length) return [{ tool: 'Bash', content: command.trim() }]
  const contents = [...new Set(cmds.map(ruleForArgv))]
  return contents.map((content) => ({ tool: 'Bash', content }))
}

function argvMatches(rule: string, argv: string[]): boolean {
  if (rule.endsWith(':*')) {
    const prefix = rule.slice(0, -2).trim().split(/\s+/)
    return prefix.length <= argv.length && prefix.every((w, i) => w === argv[i])
  }
  return rule === argv.join(' ')
}

/** Uma regra sozinha (de qualquer ferramenta) libera este pedido? */
export function ruleAllows(rule: AllowRule, toolName: string, input: Record<string, unknown>): boolean {
  if (rule.tool !== toolName) return false
  if (toolName !== 'Bash' || !rule.content) return true
  return bashAllowed([rule], String(input.command ?? ''))
}

/** O comando é liberado pelas regras: cada comando simples bate com alguma regra. */
export function bashAllowed(rules: AllowRule[], command: string): boolean {
  const bash = rules.filter((r) => r.tool === 'Bash')
  if (bash.some((r) => !r.content)) return true
  const cmd = command.trim()
  if (bash.some((r) => r.content === cmd)) return true // regra exata antiga
  const cmds = ruleCommands(cmd)
  if (!cmds?.length) return false
  return cmds.every((argv) => bash.some((r) => argvMatches(r.content!, argv)))
}

/** Liberado por alguma regra do projeto? */
export function allowedByRules(rules: AllowRule[], toolName: string, input: Record<string, unknown>): boolean {
  if (toolName === 'Bash') return bashAllowed(rules, String(input.command ?? ''))
  return rules.some((r) => r.tool === toolName)
}

/** Junta regras novas às que já existem, sem repetir. */
export function mergeRules(current: AllowRule[], add: AllowRule[]): AllowRule[] {
  const key = (r: AllowRule): string => `${r.tool}|${r.content ?? ''}`
  const seen = new Set(current.map(key))
  const out = [...current]
  for (const r of add) if (!seen.has(key(r))) (seen.add(key(r)), out.push(r))
  return out
}

/**
 * Regras antigas de Bash com o comando inteiro viram prefixos (uma vez, ao abrir o app).
 * Comandos que não dá para analisar continuam como estão.
 */
export function upgradeRules(rules: AllowRule[]): AllowRule[] {
  let out: AllowRule[] = []
  for (const r of rules) {
    if (r.tool !== 'Bash' || !r.content || r.content.endsWith(':*')) out = mergeRules(out, [r])
    else out = mergeRules(out, rulesForCommand(r.content))
  }
  return out
}
