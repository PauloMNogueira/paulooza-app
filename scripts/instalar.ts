// npm run instalar: o jeito único de atualizar o Paulooza em /Applications.
//   1. gera o build numa pasta temporária (~/Library/Caches/dev.paulo.paulooza/instalar/<data>);
//   2. confere o bundle id e a assinatura ad-hoc (o macOS não pede permissões de novo);
//   3. se o Paulooza estiver aberto com conversa trabalhando, não fecha: avisa e oferece agendar
//      para quando ficar livre; se estiver livre, fecha, troca o .app de uma vez e reabre.
// Os dados (pasta de dados, Keychain, permissões de notificação) não são tocados.
//
//   npm run instalar                    instala agora (ou pergunta se pode agendar)
//   npm run instalar -- --agendar       se estiver ocupado, instala sozinho quando ficar livre
//   npm run instalar -- --esperar       se estiver ocupado, espera aqui mesmo
//   npm run instalar -- --abrir         abre o app no fim mesmo que ele estivesse fechado
//   npm run instalar -- --cancelar      cancela uma instalação agendada
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { fileURLToPath } from 'node:url'
import { checkBundle, plistValue, quitApps, readBusy, runningApps, swapApp, type Busy } from './instalar-lib.ts'
import { readBuildVersion } from '../src/main/build-version.ts'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const DEST = process.env.PAULOOZA_INSTALAR_DESTINO || '/Applications/Paulooza.app'
const DATA = process.env.PAULOOZA_DATA_DIR || join(homedir(), 'Library', 'Application Support', 'Paulooza', 'motor')
const CACHE = join(homedir(), 'Library', 'Caches', 'dev.paulo.paulooza', 'instalar')
const LOG = join(homedir(), 'Library', 'Logs', 'Paulooza', 'instalar.log')
const PIDFILE = join(CACHE, 'agendado.pid')
const CHECK_EVERY = 15_000
const MAX_WAIT = 24 * 60 * 60 * 1000

const args = process.argv.slice(2)
const has = (f: string): boolean => args.includes(f)
const argAfter = (f: string): string | undefined => {
  const i = args.indexOf(f)
  return i >= 0 ? args[i + 1] : undefined
}

const stamp = (): string => new Date().toLocaleString('pt-BR')
const say = (s: string): void => console.log(`[instalar ${stamp()}] ${s}`)
const fail = (s: string, code = 1): never => {
  console.error(`[instalar] ${s}`)
  process.exit(code)
}

function busyNow(): { open: boolean; busy: Busy[] } {
  const apps = runningApps()
  return { open: apps.length > 0, busy: apps.length ? readBusy(DATA) : [] }
}

function build(): { app: string; dir: string } {
  const { versao, semver } = readBuildVersion(ROOT)
  const dir = join(CACHE, new Date().toISOString().replace(/[:.]/g, '-'))
  mkdirSync(dir, { recursive: true })
  say(`gerando o build ${versao} em ${dir}`)
  const run = (cmd: string, a: string[]): void => {
    execFileSync(cmd, a, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, PAULOOZA_VERSION: versao } })
  }
  run('npx', ['electron-vite', 'build'])
  run('npx', [
    'electron-builder',
    '--mac',
    '--dir',
    `-c.directories.output=${dir}`,
    ...(semver ? [`-c.extraMetadata.version=${semver}`] : [])
  ])
  const sub = readdirSync(dir).find((d) => existsSync(join(dir, d, 'Paulooza.app')))
  if (!sub) fail(`o build não gerou o Paulooza.app em ${dir}`)
  const app = join(dir, sub!, 'Paulooza.app')
  checkBundle(app)
  say(`build pronto e assinado como dev.paulo.paulooza (${versao})`)
  return { app, dir }
}

/** Fecha o app, troca o .app e reabre. Devolve false se apareceu conversa trabalhando no caminho. */
async function apply(app: string, opts: { abrir: boolean }): Promise<boolean> {
  const apps = runningApps()
  const busy = apps.length ? readBusy(DATA) : []
  if (busy.length) return false
  const reopen = apps.length > 0 || opts.abrir
  if (apps.length) await quitApps(apps, 30_000, say)
  swapApp(app, DEST, say)
  say(`instalado: ${DEST} (${readBuildVersion(ROOT).versao}; Info.plist ${plistValue(DEST, 'CFBundleShortVersionString') ?? '?'})`)
  if (reopen) {
    execFileSync('/usr/bin/open', [DEST])
    say('Paulooza reaberto')
  }
  return true
}

/** Espera nenhuma conversa estar trabalhando (duas leituras seguidas) e instala. */
async function waitAndApply(app: string, opts: { abrir: boolean }): Promise<void> {
  const start = Date.now()
  let freeTicks = 0
  for (;;) {
    const { busy } = busyNow()
    freeTicks = busy.length ? 0 : freeTicks + 1
    if (freeTicks >= 2 && (await apply(app, opts))) return
    if (Date.now() - start > MAX_WAIT) fail('desisti depois de 24 horas esperando as conversas terminarem')
    await new Promise((r) => setTimeout(r, CHECK_EVERY))
  }
}

function schedule(app: string, dir: string, abrir: boolean): void {
  cancelScheduled(false)
  mkdirSync(dirname(LOG), { recursive: true })
  const out = openSync(LOG, 'a')
  const child = spawn(process.execPath, [...process.execArgv, fileURLToPath(import.meta.url), '--aplicar', app, '--pasta-build', dir, ...(abrir ? ['--abrir'] : [])], {
    cwd: ROOT,
    detached: true,
    stdio: ['ignore', out, out],
    env: process.env
  })
  child.unref()
  mkdirSync(CACHE, { recursive: true })
  writeFileSync(PIDFILE, JSON.stringify({ pid: child.pid, dir }))
  say(`agendado (pid ${child.pid}): instalo sozinho quando nenhuma conversa estiver trabalhando. Acompanhe em ${LOG}`)
}

function cancelScheduled(verbose = true): void {
  if (!existsSync(PIDFILE)) {
    if (verbose) say('não há instalação agendada')
    return
  }
  let job: { pid?: number; dir?: string } = {}
  try {
    job = JSON.parse(readFileSync(PIDFILE, 'utf8')) as typeof job
  } catch {
    /* arquivo antigo ou quebrado */
  }
  try {
    if (job.pid) process.kill(job.pid, 'SIGTERM')
    say(`instalação agendada (pid ${job.pid}) cancelada`)
  } catch {
    if (verbose) say('a instalação agendada já tinha terminado')
  }
  if (job.dir?.startsWith(CACHE)) rmSync(job.dir, { recursive: true, force: true })
  rmSync(PIDFILE, { force: true })
}

async function ask(q: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  const a = (await rl.question(q)).trim().toLowerCase()
  rl.close()
  return a === 's' || a === 'sim'
}

async function main(): Promise<void> {
  if (process.platform !== 'darwin') fail('só no macOS')
  if (has('--cancelar')) return cancelScheduled()

  // Modo agendado: o build já existe; espera ficar livre e instala.
  const staged = argAfter('--aplicar')
  if (staged) {
    say(`esperando o Paulooza ficar livre para instalar ${staged}`)
    await waitAndApply(staged, { abrir: has('--abrir') })
    const dir = argAfter('--pasta-build')
    if (dir) rmSync(dir, { recursive: true, force: true })
    rmSync(PIDFILE, { force: true })
    return
  }

  const { app, dir } = build()
  const { open, busy } = busyNow()
  if (busy.length) {
    say(`o Paulooza está aberto com ${busy.length === 1 ? '1 conversa trabalhando' : `${busy.length} conversas trabalhando`}; não fechei:`)
    for (const b of busy) console.log(`  - ${b.title}`)
    if (has('--esperar')) {
      say('esperando ficar livre…')
      await waitAndApply(app, { abrir: has('--abrir') })
    } else if (has('--agendar') || (await ask('Agendar para instalar sozinho quando ficar livre? (s/N) '))) {
      schedule(app, dir, has('--abrir'))
      return
    } else {
      say(`não instalei. Rode de novo quando terminar, ou: npm run instalar -- --agendar`)
      rmSync(dir, { recursive: true, force: true })
      process.exitCode = 2
      return
    }
  } else {
    if (open) say('o Paulooza está aberto e livre: fechando, trocando e reabrindo')
    if (!(await apply(app, { abrir: has('--abrir') }))) {
      say('uma conversa começou a trabalhar agora; agende com npm run instalar -- --agendar')
      process.exitCode = 2
      return
    }
  }
  rmSync(dir, { recursive: true, force: true })
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)))
