// Terminal do painel da direita (SPEC seção 12): um shell de verdade (node-pty) por conversa ou
// worker, na pasta onde ela roda. O terminal sobrevive a trocar de conversa e a fechar o painel;
// só termina quando a conversa é encerrada, quando o shell sai ou quando o motor fecha.
// A tela fala com ele por WebSocket (/terminal): o motor manda a saída e recebe teclas e tamanho.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import type { IPty } from 'node-pty'
import type { WebSocket } from 'ws'

/** Quanto da saída recente fica guardado para redesenhar o terminal ao reabrir. */
export const SCROLLBACK_BYTES = 256 * 1024

export interface TerminalSpec {
  cwd: string
  /** CLAUDE_CONFIG_DIR do perfil da conversa (vazio = conta padrão do Mac). */
  configDir?: string
}

/** Mensagens da tela para o motor. */
export type TerminalInput = { t: 'in'; d: string } | { t: 'resize'; cols: number; rows: number }
/** Mensagens do motor para a tela. */
export type TerminalOutput = { t: 'out'; d: string } | { t: 'exit'; code: number } | { t: 'cwd'; cwd: string }

interface Session {
  pty: IPty
  cwd: string
  buffer: string
  clients: Set<WebSocket>
}

type Spawn = typeof import('node-pty').spawn

/** Guarda só o fim da saída, cortando numa quebra de linha para não começar no meio de um código de cor. */
export function trimScrollback(buf: string, max = SCROLLBACK_BYTES): string {
  if (buf.length <= max) return buf
  const cut = buf.length - max
  const nl = buf.indexOf('\n', cut)
  return nl === -1 ? buf.slice(cut) : buf.slice(nl + 1)
}

export function parseInput(raw: string): TerminalInput | undefined {
  try {
    const m = JSON.parse(raw) as TerminalInput
    if (m.t === 'in' && typeof m.d === 'string') return m
    if (m.t === 'resize' && Number.isInteger(m.cols) && Number.isInteger(m.rows) && m.cols > 0 && m.rows > 0)
      return { t: 'resize', cols: Math.min(m.cols, 1000), rows: Math.min(m.rows, 500) }
  } catch {
    /* ignora */
  }
  return undefined
}

export class Terminals {
  private sessions = new Map<string, Session>()
  private creating = new Map<string, Promise<Session>>()
  private spawnFn?: Spawn

  private opts: {
    env: Record<string, string | undefined>
    log: (...args: unknown[]) => void
    /** Para testes: troca o node-pty. */
    spawn?: Spawn
  }

  constructor(opts: Terminals['opts']) {
    this.opts = opts
    this.spawnFn = opts.spawn
  }

  private async spawner(): Promise<Spawn> {
    // Carrega só quando o Paulo abre o primeiro terminal (módulo nativo).
    if (!this.spawnFn) this.spawnFn = (await import('node-pty')).spawn
    return this.spawnFn
  }

  has(id: string): boolean {
    return this.sessions.has(id)
  }

  /** Liga uma tela ao terminal da conversa, criando o shell se ainda não existir. */
  async attach(id: string, spec: TerminalSpec, ws: WebSocket, size?: { cols: number; rows: number }): Promise<void> {
    const session = await this.sessionFor(id, spec, size)
    if (ws.readyState !== ws.OPEN) return
    session.clients.add(ws)
    send(ws, { t: 'cwd', cwd: session.cwd })
    if (session.buffer) send(ws, { t: 'out', d: session.buffer })
    ws.on('message', (data) => {
      const m = parseInput(String(data))
      if (!m || this.sessions.get(id) !== session) return
      if (m.t === 'in') session.pty.write(m.d)
      else session.pty.resize(m.cols, m.rows)
    })
    ws.on('close', () => session.clients.delete(ws))
  }

  /** Sem tamanho, quem chega não redimensiona um terminal que já existe. */
  private sessionFor(id: string, spec: TerminalSpec, size?: { cols: number; rows: number }): Promise<Session> {
    const s = this.sessions.get(id)
    if (s) {
      if (size) s.pty.resize(size.cols, size.rows)
      return Promise.resolve(s)
    }
    let p = this.creating.get(id)
    if (!p) {
      p = this.create(id, spec, size?.cols ?? 80, size?.rows ?? 24).finally(() => this.creating.delete(id))
      this.creating.set(id, p)
    }
    return p
  }

  private async create(id: string, spec: TerminalSpec, cols: number, rows: number): Promise<Session> {
    const spawn = await this.spawner()
    const shell = this.opts.env.SHELL || '/bin/zsh'
    const cwd = existsSync(spec.cwd) ? spec.cwd : homedir()
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(this.opts.env)) if (v !== undefined) env[k] = v
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'
    env.TERM_PROGRAM = 'Paulooza'
    if (!env.LANG) env.LANG = 'pt_BR.UTF-8'
    // O `claude` digitado aqui usa a conta do perfil da conversa.
    if (spec.configDir) env.CLAUDE_CONFIG_DIR = spec.configDir
    else delete env.CLAUDE_CONFIG_DIR
    const pty = spawn(shell, ['-l'], { name: 'xterm-256color', cwd, env, cols, rows })
    const session: Session = { pty, cwd, buffer: '', clients: new Set() }
    this.sessions.set(id, session)
    pty.onData((d) => {
      session.buffer = trimScrollback(session.buffer + d)
      for (const ws of session.clients) send(ws, { t: 'out', d })
    })
    pty.onExit(({ exitCode }) => {
      if (this.sessions.get(id) === session) this.sessions.delete(id)
      for (const ws of session.clients) send(ws, { t: 'exit', code: exitCode })
    })
    this.opts.log(`terminal aberto (${id}) em ${cwd}`)
    return session
  }

  /** A conversa foi encerrada: fecha o shell dela. */
  kill(id: string): void {
    const s = this.sessions.get(id)
    if (!s) return
    this.sessions.delete(id)
    for (const ws of s.clients) send(ws, { t: 'exit', code: 0 })
    try {
      s.pty.kill()
    } catch {
      /* já saiu */
    }
  }

  killAll(): void {
    for (const id of [...this.sessions.keys()]) this.kill(id)
  }
}

function send(ws: WebSocket, m: TerminalOutput): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(m))
}
