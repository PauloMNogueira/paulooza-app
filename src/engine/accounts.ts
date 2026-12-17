// Contas do Claude de cada perfil (SPEC seção 2, Perfis).
// Cada perfil roda com o seu CLAUDE_CONFIG_DIR. O app nunca vê token nem senha:
//   - "conectar/trocar" roda `claude auth login` naquele CLAUDE_CONFIG_DIR, que abre o navegador
//     e guarda a credencial no Keychain do macOS com um nome próprio daquela pasta;
//   - o status vem de `claude auth status --json` (e-mail, organização, plano).
// O modo "padrao" usa a conta já logada neste Mac (~/.claude) sem copiar nada: o app só deixa de
// passar CLAUDE_CONFIG_DIR. Nesse modo o app não faz login nem logout (não mexe no login atual).
import { spawn, type ChildProcess } from 'node:child_process'
import { createRequire } from 'node:module'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { Account } from '../renderer/src/api/types'
import type { Store, StoredProfile } from './store'
import { expandHome } from './paths'

const LOGIN_TIMEOUT = 15 * 60 * 1000

/** Caminho do Claude Code que vem com o SDK (o mesmo que as conversas usam). */
export function bundledClaudePath(): string | undefined {
  try {
    const req = createRequire(__filename)
    const pkg = req.resolve(`@anthropic-ai/claude-agent-sdk-${process.platform}-${process.arch}/package.json`)
    const bin = join(dirname(pkg), 'claude')
    return existsSync(bin) ? bin : undefined
  } catch {
    return undefined
  }
}

interface LoginRun {
  proc: ChildProcess
  url?: string
  timer: NodeJS.Timeout
  /** O Paulo cancelou (ou o tempo acabou): não é erro do login. */
  stopped?: boolean
}

export class Accounts {
  private cache = new Map<string, Omit<Account, 'mode' | 'configDir' | 'login'>>()
  private logins = new Map<string, LoginRun>()
  private loginErrors = new Map<string, string>()
  private checking = new Map<string, Promise<void>>()

  constructor(
    private store: Store,
    private opts: {
      claudePath: string
      env: Record<string, string | undefined>
      log: (...args: unknown[]) => void
      changed: () => void
    }
  ) {}

  /** CLAUDE_CONFIG_DIR do perfil hoje. Vazio = conta padrão do Mac. */
  configDirFor(p: StoredProfile): string {
    if (p.accountMode === 'padrao') return ''
    if (p.accountMode === 'pasta' && p.customConfigDir) return expandHome(p.customConfigDir)
    return this.store.profileConfigDir(p.id)
  }

  private envFor(configDir: string): Record<string, string> {
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(this.opts.env)) if (v !== undefined) env[k] = v
    if (configDir) env.CLAUDE_CONFIG_DIR = configDir
    else delete env.CLAUDE_CONFIG_DIR
    return env
  }

  view(p: StoredProfile): Account {
    const configDir = this.configDirFor(p)
    const cached = this.cache.get(this.key(p))
    const run = this.logins.get(p.id)
    const erro = this.loginErrors.get(p.id)
    return {
      mode: p.accountMode,
      configDir: configDir || undefined,
      conectada: cached ? cached.conectada : null,
      email: cached?.email,
      organizacao: cached?.organizacao,
      plano: cached?.plano,
      login: run ? { state: 'aguardando', url: run.url } : erro ? { state: 'erro', erro } : undefined
    }
  }

  /** Conectada segundo a última verificação (null = não sabe ainda). */
  isConnected(p: StoredProfile): boolean | null {
    return this.cache.get(this.key(p))?.conectada ?? null
  }

  private key(p: StoredProfile): string {
    return `${p.id}|${this.configDirFor(p)}`
  }

  /** Lê o status da conta (`claude auth status --json`). */
  refresh(p: StoredProfile): Promise<void> {
    const key = this.key(p)
    const running = this.checking.get(key)
    if (running) return running
    const configDir = this.configDirFor(p)
    const job = new Promise<void>((resolve) => {
      const proc = spawn(this.opts.claudePath, ['auth', 'status', '--json'], {
        env: this.envFor(configDir),
        stdio: ['ignore', 'pipe', 'pipe']
      })
      let out = ''
      proc.stdout!.on('data', (d: Buffer) => (out += d.toString()))
      proc.stderr!.on('data', () => {})
      const done = (): void => {
        try {
          const s = JSON.parse(out) as {
            loggedIn?: boolean
            email?: string
            orgName?: string
            subscriptionType?: string
          }
          this.cache.set(key, {
            conectada: !!s.loggedIn,
            email: s.email || undefined,
            organizacao: s.orgName || undefined,
            plano: s.subscriptionType || undefined
          })
        } catch {
          this.opts.log('status da conta ilegível', p.id)
          this.cache.set(key, { conectada: false })
        }
        this.checking.delete(key)
        this.opts.changed()
        resolve()
      }
      proc.on('error', (e) => {
        this.opts.log('não consegui rodar o Claude Code', e)
        out = ''
        done()
      })
      proc.on('exit', done)
    })
    this.checking.set(key, job)
    return job
  }

  /** Abre o login do Claude Code no navegador, na pasta da conta do perfil. */
  login(p: StoredProfile): void {
    if (p.accountMode === 'padrao')
      throw new Error('Este perfil usa a conta padrão do Mac. Para não mexer no login atual, troque para uma conta só deste perfil.')
    if (this.logins.has(p.id)) return
    this.loginErrors.delete(p.id)
    const configDir = this.configDirFor(p)
    const proc = spawn(this.opts.claudePath, ['auth', 'login'], {
      env: this.envFor(configDir),
      stdio: ['pipe', 'pipe', 'pipe']
    })
    const run: LoginRun = {
      proc,
      timer: setTimeout(() => {
        this.loginErrors.set(p.id, 'O login demorou demais e foi cancelado.')
        run.stopped = true
        proc.kill('SIGTERM')
      }, LOGIN_TIMEOUT)
    }
    this.logins.set(p.id, run)
    let out = ''
    const onData = (d: Buffer): void => {
      out += d.toString()
      const m = /https:\/\/\S+/.exec(out)
      if (m && !run.url) {
        run.url = m[0]
        this.opts.changed()
      }
    }
    proc.stdout!.on('data', onData)
    proc.stderr!.on('data', onData)
    proc.on('error', (e) => this.loginErrors.set(p.id, `Não consegui abrir o login: ${e.message}`))
    proc.on('exit', (code, signal) => {
      clearTimeout(run.timer)
      this.logins.delete(p.id)
      if (code !== 0 && !run.stopped && !this.loginErrors.has(p.id)) {
        const last = out
          .trim()
          .split('\n')
          .filter((l) => l.trim() && !/paste code|https:\/\/|opening browser|didn't open/i.test(l))
          .pop()
        this.loginErrors.set(p.id, last ? `O login não terminou: ${last}` : 'O login não terminou.')
      }
      this.opts.log(`login do perfil ${p.id} terminou (código ${code ?? signal})`)
      void this.refresh(p)
    })
    this.opts.changed()
  }

  cancelLogin(profileId: string): void {
    const run = this.logins.get(profileId)
    if (!run) return
    this.loginErrors.delete(profileId)
    run.stopped = true
    run.proc.kill('SIGTERM')
  }

  clearError(profileId: string): void {
    this.loginErrors.delete(profileId)
  }

  stopAll(): void {
    for (const run of this.logins.values()) {
      run.stopped = true
      run.proc.kill('SIGTERM')
    }
  }
}
