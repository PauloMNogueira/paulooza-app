// Inicia o motor (src/engine) como processo Node separado, usando o próprio Electron
// em modo Node. Gera o token local, espera a porta e reinicia o motor se ele cair.
import { app } from 'electron'
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'

export interface EngineInfo {
  url: string
  token: string
}

// Testes de ponta a ponta podem fixar o token (PAULOOZA_TEST_TOKEN); o app normal gera um a cada abertura.
const token = process.env.PAULOOZA_TEST_TOKEN || randomBytes(24).toString('hex')
let child: ChildProcess | null = null
let ready: Promise<EngineInfo> | null = null
let quitting = false

/** PATH do shell de login: o app aberto pelo Finder recebe um PATH mínimo. */
function loginShellPath(): Promise<string | undefined> {
  const shell = process.env.SHELL || '/bin/zsh'
  return new Promise((resolve) => {
    execFile(shell, ['-ilc', 'printf "__PATH__%s__PATH__" "$PATH"'], { timeout: 5000 }, (err, stdout) => {
      const m = /__PATH__(.*)__PATH__/.exec(String(stdout ?? ''))
      resolve(err || !m ? undefined : m[1])
    })
  })
}

export function dataDir(): string {
  return process.env.PAULOOZA_DATA_DIR || join(app.getPath('userData'), 'motor')
}

function start(): Promise<EngineInfo> {
  return loginShellPath().then(
    (shellPath) =>
      new Promise<EngineInfo>((resolve, reject) => {
        const proc = spawn(process.execPath, [join(__dirname, 'engine.js')], {
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: '1',
            PAULOOZA_TOKEN: token,
            PAULOOZA_DATA_DIR: dataDir(),
            PAULOOZA_PORT: process.env.PAULOOZA_PORT ?? '0',
            ...(shellPath ? { PAULOOZA_SHELL_PATH: shellPath } : {})
          },
          stdio: ['pipe', 'pipe', 'pipe']
        })
        child = proc
        let settled = false
        let buf = ''
        proc.stdout!.on('data', (d: Buffer) => {
          buf += d.toString()
          const m = /PAULOOZA_ENGINE_READY (\{.*\})/.exec(buf)
          if (m && !settled) {
            settled = true
            const { port } = JSON.parse(m[1]) as { port: number }
            resolve({ url: `http://127.0.0.1:${port}`, token })
          }
        })
        proc.stderr!.on('data', (d: Buffer) => process.stderr.write(d))
        proc.on('exit', (code) => {
          child = null
          if (!settled) {
            settled = true
            reject(new Error(`O motor saiu com código ${code}`))
          }
          if (!quitting) {
            console.error(`[app] motor caiu (código ${code}); reiniciando`)
            ready = null
            setTimeout(() => void engineInfo().catch(() => {}), 1000)
          }
        })
      })
  )
}

export function engineInfo(): Promise<EngineInfo> {
  if (!ready) {
    ready = start()
    ready.catch(() => (ready = null))
  }
  return ready
}

export function stopEngine(): void {
  quitting = true
  if (!child) return
  child.stdin?.end() // o motor grava o que falta e sai
  const c = child
  setTimeout(() => c.kill('SIGTERM'), 1500)
}
