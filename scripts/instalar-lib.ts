// Regras do instalador (npm run instalar), separadas para teste.
// Nada aqui faz build: só lê o estado do app, acha as instâncias abertas e troca o .app.
import { execFileSync, spawnSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, renameSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'

export const BUNDLE_ID = 'dev.paulo.paulooza'

export interface RunningApp {
  pid: number
  /** Caminho do .app (…/Paulooza.app). */
  app: string
  /** Processos do motor dessa instância. */
  engines: number[]
}

/** Instâncias do Paulooza abertas, a partir da saída de `ps -axo pid=,ppid=,command=`. */
export function parseProcesses(ps: string): RunningApp[] {
  const rows = ps
    .split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter((m): m is RegExpExecArray => !!m)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), cmd: m[3] }))
  const mainRe = /^(.*\/Paulooza\.app)\/Contents\/MacOS\/Paulooza\s*$/
  const apps: RunningApp[] = []
  for (const r of rows) {
    const m = mainRe.exec(r.cmd)
    if (m) apps.push({ pid: r.pid, app: m[1], engines: [] })
  }
  for (const r of rows)
    if (/\/Paulooza\.app\/Contents\/MacOS\/Paulooza\s+\S*engine\.js/.test(r.cmd)) apps.find((a) => a.pid === r.ppid)?.engines.push(r.pid)
  return apps
}

export function runningApps(): RunningApp[] {
  return parseProcesses(execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }))
}

export interface Busy {
  id: string
  title: string
}

/** Conversas (e workers) trabalhando agora, segundo o estado.json do motor. */
export function busyConversations(estado: string | undefined): Busy[] {
  if (!estado) return []
  try {
    const s = JSON.parse(estado) as { conversations?: { id: string; title?: string; status?: string; archived?: boolean }[] }
    return (s.conversations ?? []).filter((c) => c.status === 'trabalhando' && !c.archived).map((c) => ({ id: c.id, title: c.title ?? c.id }))
  } catch {
    return []
  }
}

export function readBusy(dataDir: string): Busy[] {
  const file = join(dataDir, 'estado.json')
  return busyConversations(existsSync(file) ? readFileSync(file, 'utf8') : undefined)
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

/**
 * Fecha as instâncias abertas como o próprio macOS faria (SIGTERM: o Electron fecha a janela, o
 * motor grava o que falta e sai). Depois de `timeoutMs`, força quem ficou.
 */
export async function quitApps(apps: RunningApp[], timeoutMs = 30_000, log: (s: string) => void = () => {}): Promise<void> {
  const pids = apps.flatMap((a) => [a.pid, ...a.engines])
  for (const a of apps) {
    log(`fechando o Paulooza (${a.app}, pid ${a.pid})`)
    try {
      process.kill(a.pid, 'SIGTERM')
    } catch {
      /* já saiu */
    }
  }
  const start = Date.now()
  while (pids.some(alive) && Date.now() - start < timeoutMs) await new Promise((r) => setTimeout(r, 250))
  for (const pid of pids.filter(alive)) {
    log(`o processo ${pid} não saiu a tempo; forçando`)
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      /* ok */
    }
  }
}

/**
 * Troca o .app de forma atômica: copia o novo ao lado do destino (mesmo volume) e troca os dois
 * nomes de uma vez (renamex_np com RENAME_SWAP). Sem o python3 do sistema, cai para dois renames
 * seguidos (o intervalo é de milissegundos). O antigo é apagado no fim.
 */
export function swapApp(staged: string, dest: string, log: (s: string) => void = () => {}): void {
  if (!existsSync(join(staged, 'Contents', 'Info.plist'))) throw new Error(`Não achei o app novo em ${staged}`)
  const dir = dirname(dest)
  const next = join(dir, `.${basename(dest)}.novo`)
  rmSync(next, { recursive: true, force: true })
  // ditto mantém atributos, links e a assinatura; cpSync é a reserva.
  const ditto = spawnSync('/usr/bin/ditto', [staged, next])
  if (ditto.status !== 0) cpSync(staged, next, { recursive: true, verbatimSymlinks: true })
  if (!existsSync(dest)) {
    renameSync(next, dest)
    log(`instalado em ${dest}`)
    return
  }
  const swap = spawnSync(
    'python3',
    ['-c', 'import ctypes,sys;l=ctypes.CDLL(None);sys.exit(0 if l.renamex_np(sys.argv[1].encode(),sys.argv[2].encode(),2)==0 else 1)', next, dest],
    { stdio: 'ignore' }
  )
  if (swap.status === 0) log('trocado de uma vez (renamex_np)')
  else {
    const old = join(dir, `.${basename(dest)}.antigo`)
    rmSync(old, { recursive: true, force: true })
    renameSync(dest, old)
    renameSync(next, dest)
    renameSync(old, next)
    log('trocado com dois renames')
  }
  // Depois da troca, o antigo está em `next`.
  rmSync(next, { recursive: true, force: true })
}

/** Lê uma chave do Info.plist do .app. */
export function plistValue(app: string, key: string): string | undefined {
  try {
    return execFileSync('/usr/bin/plutil', ['-extract', key, 'raw', join(app, 'Contents', 'Info.plist')], { encoding: 'utf8' }).trim()
  } catch {
    return undefined
  }
}

/** O app novo é o Paulooza, assinado ad-hoc com o bundle id (senão o macOS pede permissões de novo). */
export function checkBundle(app: string): void {
  const id = plistValue(app, 'CFBundleIdentifier')
  if (id !== BUNDLE_ID) throw new Error(`Bundle id inesperado: ${id} (esperava ${BUNDLE_ID}).`)
  const verify = spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' })
  if (verify.status !== 0) throw new Error(`Assinatura inválida: ${verify.stderr.trim()}`)
  const info = spawnSync('/usr/bin/codesign', ['-dv', app], { encoding: 'utf8' })
  const ident = /Identifier=(\S+)/.exec(`${info.stderr}${info.stdout}`)?.[1]
  if (ident !== BUNDLE_ID) throw new Error(`Assinado como ${ident}, não como ${BUNDLE_ID}.`)
}
