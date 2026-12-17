// Modelos do Claude que a conta de cada perfil pode usar (para escolher por conversa e worker).
// A lista vem do próprio Claude Code (supportedModels), sem mandar mensagem: abre, pergunta e fecha.
import { tmpdir } from 'node:os'
import type { ModelOption } from '../renderer/src/api/types'

export interface RawModel {
  value: string
  resolvedModel?: string
  displayName: string
  description?: string
  overflow?: boolean
}

const CACHE_MS = 60 * 60_000

/** Descrição curta em português pela família (o Claude Code manda em inglês). */
function descricao(m: RawModel): string {
  const id = `${m.value} ${m.resolvedModel ?? ''}`.toLowerCase()
  if (id.includes('fable')) return 'Para os desafios mais difíceis e longos'
  if (id.includes('opus')) return 'Para trabalho complexo e o dia a dia'
  if (id.includes('sonnet')) return 'Mais econômico, para tarefas simples'
  if (id.includes('haiku')) return 'O mais rápido, para respostas curtas'
  return m.description ?? ''
}

/** Lista do Claude Code → opções da tela. "default" vira o "Padrão da conta" (sem modelo escolhido). */
export function toOptions(raw: RawModel[]): ModelOption[] {
  const def = raw.find((m) => m.value === 'default')
  const out: ModelOption[] = []
  for (const m of raw) {
    if (m.value === 'default') continue
    out.push({ value: m.value, nome: m.displayName, descricao: descricao(m), id: m.resolvedModel ?? m.value, outro: !!m.overflow })
  }
  if (def) {
    const nome = raw.find((m) => m.value !== 'default' && m.resolvedModel && m.resolvedModel === def.resolvedModel)?.displayName
    out.unshift({ value: '', nome: nome ? `Padrão (${nome})` : 'Padrão da conta', descricao: 'O que a conta usa sem escolha', id: def.resolvedModel ?? '', outro: false })
  }
  return out
}

/** Acha o modelo por valor, id ou nome ("sonnet", "Sonnet 5.5", "claude-sonnet-5-5"). */
export function matchModel(options: ModelOption[], wanted: string): ModelOption | undefined {
  const w = wanted.trim().toLowerCase()
  if (!w) return undefined
  const real = options.filter((o) => o.value)
  return (
    real.find((o) => o.value.toLowerCase() === w) ??
    real.find((o) => o.id.toLowerCase() === w) ??
    real.find((o) => o.nome.toLowerCase() === w) ??
    // "sonnet 5.5" / "o sonnet": o principal da família primeiro
    real.find((o) => !o.outro && (w.includes(o.value.toLowerCase()) || o.nome.toLowerCase().includes(w)))
  )
}

/** Nome para mostrar de um modelo guardado (sem a lista, cai no próprio valor). */
export function modelLabel(options: ModelOption[] | undefined, value: string | undefined): string | undefined {
  if (!value) return undefined
  return options?.find((o) => o.value === value)?.nome ?? value
}

export class ModelCatalog {
  private cache = new Map<string, { at: number; list: ModelOption[] }>()
  private reading = new Map<string, Promise<ModelOption[]>>()
  private opts: { claudePath?: string; env: Record<string, string | undefined>; log: (...args: unknown[]) => void }

  constructor(opts: ModelCatalog['opts']) {
    this.opts = opts
  }

  cached(configDir: string): ModelOption[] | undefined {
    return this.cache.get(configDir)?.list
  }

  list(configDir: string, fresh = false): Promise<ModelOption[]> {
    const c = this.cache.get(configDir)
    if (c && !fresh && Date.now() - c.at < CACHE_MS) return Promise.resolve(c.list)
    const running = this.reading.get(configDir)
    if (running) return running
    const job = this.read(configDir)
      .then((list) => {
        this.cache.set(configDir, { at: Date.now(), list })
        return list
      })
      .finally(() => this.reading.delete(configDir))
    this.reading.set(configDir, job)
    return job
  }

  private async read(configDir: string): Promise<ModelOption[]> {
    let release: () => void = () => {}
    const prompt = (async function* () {
      await new Promise<void>((r) => (release = r))
    })()
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(this.opts.env)) if (v !== undefined) env[k] = v
    if (configDir) env.CLAUDE_CONFIG_DIR = configDir
    else delete env.CLAUDE_CONFIG_DIR
    let q: { supportedModels(): Promise<RawModel[]>; close(): void } | undefined
    try {
      const { query } = await import('@anthropic-ai/claude-agent-sdk')
      q = query({
        prompt: prompt as AsyncIterable<never>,
        options: { env, cwd: tmpdir(), settingSources: [], pathToClaudeCodeExecutable: this.opts.claudePath || undefined }
      }) as unknown as typeof q
      const raw = await Promise.race([
        q!.supportedModels(),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('O Claude Code demorou demais para listar os modelos.')), 30_000))
      ])
      return toOptions(raw)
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
