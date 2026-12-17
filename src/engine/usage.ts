// Limite de uso por projeto (SPEC seção 8).
// O uso é da conta (janela de 5h e semana); o projeto escolhe até quanto pode rodar.
// A leitura usa o /usage do Claude Code (experimental no SDK) sem mandar mensagem nenhuma:
// abre o Claude Code com uma fila vazia, pede o uso e fecha. Não gasta nada da conta.
//
// As regras (overLimit, voltaAsLabel) não dependem do resto do motor, para os testes rodarem
// com `node --test`.

import { tmpdir } from 'node:os'

export interface UsageWindow {
  /** Percentual usado, 0-100. */
  pct: number
  /** Quando a janela renova (ms). */
  renovaEm?: number
}

export interface AccountUsage {
  /** false: conta sem limite de plano (chave de API) ou leitura falhou. */
  disponivel: boolean
  cincoHoras?: UsageWindow
  semana?: UsageWindow
  /** Quando foi lido (ms). */
  lidoEm: number
  erro?: string
}

/** Regra do projeto: rodar só até a conta chegar a X% (vazio = sem limite naquela janela). */
export interface UsageLimit {
  cincoHoras?: number
  semana?: number
}

export type LimitCheck = { passou: false } | { passou: true; ate: number; motivo: string }

const WINDOW_NAME = { cincoHoras: 'da janela de 5h', semana: 'da semana' } as const

/**
 * A conta passou do limite do projeto? Devolve até quando pausar: a renovação mais tarde
 * entre as janelas que passaram (só volta quando todas estiverem abaixo).
 */
export function overLimit(limit: UsageLimit | undefined, usage: AccountUsage | undefined, now = Date.now()): LimitCheck {
  if (!limit || !usage?.disponivel) return { passou: false }
  const hits: { motivo: string; ate: number }[] = []
  for (const key of ['cincoHoras', 'semana'] as const) {
    const max = limit[key]
    const w = usage[key]
    if (max === undefined || max === null || !w) continue
    if (w.pct < max) continue
    // Sem hora de renovação conhecida: tenta de novo em 15 minutos.
    const ate = w.renovaEm && w.renovaEm > now ? w.renovaEm : now + 15 * 60 * 1000
    hits.push({ ate, motivo: `a conta chegou a ${Math.round(w.pct)}% ${WINDOW_NAME[key]} (limite do projeto: ${max}%)` })
  }
  if (!hits.length) return { passou: false }
  return { passou: true, ate: Math.max(...hits.map((h) => h.ate)), motivo: hits.map((h) => h.motivo).join(' e ') }
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

/** "14h", "14h30", "amanhã às 9h", "seg às 10h59". */
export function voltaAsLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts)
  const hour = `${d.getHours()}h${d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : ''}`
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(d) - day(new Date(now))) / 86400000)
  if (days <= 0) return hour
  if (days === 1) return `amanhã às ${hour}`
  if (days < 7) return `${WEEKDAYS[d.getDay()]} às ${hour}`
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} às ${hour}`
}

/** Valida o limite vindo da tela (1 a 100, ou vazio). */
export function cleanLimit(raw: unknown): UsageLimit | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const out: UsageLimit = {}
  for (const key of ['cincoHoras', 'semana'] as const) {
    const v = (raw as Record<string, unknown>)[key]
    if (v === undefined || v === null || v === '') continue
    const n = Math.round(Number(v))
    if (!Number.isFinite(n) || n < 1 || n > 100) throw new Error('O limite precisa ser um número de 1 a 100.')
    out[key] = n
  }
  return out.cincoHoras !== undefined || out.semana !== undefined ? out : undefined
}

// ---------- leitura ----------


interface RawWindow {
  utilization?: number | null
  utilization_precise?: number | null
  resets_at?: string | null
}
interface RawUsage {
  rate_limits_available?: boolean
  rate_limits?: { five_hour?: RawWindow | null; seven_day?: RawWindow | null } | null
}

/** Converte a resposta do /usage do Claude Code. */
export function parseUsage(raw: RawUsage, now = Date.now()): AccountUsage {
  const win = (w: RawWindow | null | undefined): UsageWindow | undefined => {
    if (!w || typeof w.utilization !== 'number') return undefined
    const renova = w.resets_at ? Date.parse(w.resets_at) : NaN
    return { pct: w.utilization_precise ?? w.utilization, renovaEm: Number.isFinite(renova) ? renova : undefined }
  }
  if (!raw.rate_limits_available || !raw.rate_limits) return { disponivel: false, lidoEm: now }
  return { disponivel: true, cincoHoras: win(raw.rate_limits.five_hour), semana: win(raw.rate_limits.seven_day), lidoEm: now }
}

/** Algo que sabe pedir o /usage (um query() já aberto de uma conversa, ou um aberto só para isso). */
export type UsageSource = { usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET(o?: { skipBehaviors?: boolean }): Promise<unknown> }

export interface UsageReaderOptions {
  claudePath?: string
  env: Record<string, string | undefined>
  log: (...args: unknown[]) => void
  /** Uso de uma conta mudou (para a tela). */
  changed?: (configDir: string, usage: AccountUsage) => void
}

export class UsageReader {
  private cache = new Map<string, AccountUsage>()
  private reading = new Map<string, Promise<AccountUsage>>()

  private opts: UsageReaderOptions

  constructor(opts: UsageReaderOptions) {
    this.opts = opts
  }

  /** Último uso lido da conta (sem ler de novo). */
  cached(configDir: string): AccountUsage | undefined {
    return this.cache.get(configDir)
  }

  /**
   * Uso da conta, lido de novo se o guardado for mais velho que maxAge.
   * source: query() já aberto da conversa (evita abrir outro Claude Code).
   */
  get(configDir: string, maxAge = 60_000, source?: UsageSource): Promise<AccountUsage> {
    const c = this.cache.get(configDir)
    if (c && Date.now() - c.lidoEm < maxAge) return Promise.resolve(c)
    const running = this.reading.get(configDir)
    if (running) return running
    const job = this.read(configDir, source)
      .then((u) => {
        this.cache.set(configDir, u)
        this.opts.changed?.(configDir, u)
        return u
      })
      .finally(() => this.reading.delete(configDir))
    this.reading.set(configDir, job)
    return job
  }

  private async read(configDir: string, source?: UsageSource): Promise<AccountUsage> {
    if (source) {
      try {
        return parseUsage((await withTimeout(source.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), 20_000)) as RawUsage)
      } catch (e) {
        this.opts.log('[uso] leitura pela conversa falhou, abrindo outra', e instanceof Error ? e.message : e)
      }
    }
    let release: () => void = () => {}
    const prompt = (async function* () {
      await new Promise<void>((r) => (release = r))
    })()
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(this.opts.env)) if (v !== undefined) env[k] = v
    if (configDir) env.CLAUDE_CONFIG_DIR = configDir
    else delete env.CLAUDE_CONFIG_DIR
    let q: (UsageSource & { close(): void }) | undefined
    try {
      const { query } = await import('@anthropic-ai/claude-agent-sdk')
      q = query({
        prompt: prompt as AsyncIterable<never>,
        options: { env, cwd: tmpdir(), settingSources: [], pathToClaudeCodeExecutable: this.opts.claudePath || undefined }
      }) as unknown as UsageSource & { close(): void }
      return parseUsage((await withTimeout(q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }), 30_000)) as RawUsage)
    } catch (e) {
      const erro = e instanceof Error ? e.message : String(e)
      this.opts.log('[uso] não consegui ler o uso da conta', erro)
      return { disponivel: false, lidoEm: Date.now(), erro }
    } finally {
      release()
      try {
        q?.close()
      } catch {
        /* já fechou */
      }
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('O Claude Code demorou demais para informar o uso.')), ms)
    p.then(
      (v) => {
        clearTimeout(t)
        resolve(v)
      },
      (e) => {
        clearTimeout(t)
        reject(e)
      }
    )
  })
}
