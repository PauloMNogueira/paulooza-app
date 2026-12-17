// Gasto de tokens (SPEC seção 17b, etapa 1): o motor registra tokens e custo estimado de toda
// chamada ao Claude e resume por tipo, por conversa/agente e por modelo.
//
// O Claude Code devolve em cada `result` o `modelUsage` ACUMULADO da chamada query() (e, ao
// retomar uma sessão, já soma os turnos anteriores). Por isso o registro guarda a diferença
// para a última leitura (`delta`).
//
// Registros em `<dados>/gasto/AAAA-MM.jsonl`, uma linha por resposta.

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import type { GastoTipo, LinhaGasto, ResumoGasto, UsoModelo } from '../renderer/src/api/types'
export type { GastoTipo, ResumoGasto, UsoModelo }
type LinhaResumo = LinhaGasto

export type UsoPorModelo = Record<string, UsoModelo>

export interface RegistroGasto {
  at: number
  profileId: string
  projectId?: string
  conversationId?: string
  /** Título da conversa/agente no momento (para a tela não depender de conversa apagada). */
  titulo?: string
  tipo: GastoTipo
  modelos: UsoPorModelo
}

/** `modelUsage` do Claude Code → nosso formato. */
export function fromModelUsage(mu: unknown): UsoPorModelo {
  const out: UsoPorModelo = {}
  if (!mu || typeof mu !== 'object') return out
  for (const [model, raw] of Object.entries(mu as Record<string, Record<string, unknown>>)) {
    const n = (k: string): number => (typeof raw?.[k] === 'number' && Number.isFinite(raw[k]) ? (raw[k] as number) : 0)
    out[model] = {
      input: n('inputTokens'),
      output: n('outputTokens'),
      cacheRead: n('cacheReadInputTokens'),
      cacheWrite: n('cacheCreationInputTokens'),
      custo: n('costUSD')
    }
  }
  return out
}

const CAMPOS = ['input', 'output', 'cacheRead', 'cacheWrite', 'custo'] as const

/**
 * Diferença entre duas leituras acumuladas. Se alguma coisa diminuiu (ex.: /clear, sessão sem
 * total salvo), a leitura atual é a de uma contagem nova: vale inteira.
 */
export function delta(atual: UsoPorModelo, anterior: UsoPorModelo | undefined): UsoPorModelo {
  if (!anterior) return atual
  for (const [m, a] of Object.entries(anterior)) {
    const c = atual[m]
    if (!c || CAMPOS.some((k) => c[k] < a[k] - 1e-9)) return atual
  }
  const out: UsoPorModelo = {}
  for (const [m, c] of Object.entries(atual)) {
    const a = anterior[m]
    const d = a ? { input: c.input - a.input, output: c.output - a.output, cacheRead: c.cacheRead - a.cacheRead, cacheWrite: c.cacheWrite - a.cacheWrite, custo: c.custo - a.custo } : c
    if (!vazio(d)) out[m] = d
  }
  return out
}

export function vazio(u: UsoModelo | UsoPorModelo): boolean {
  if ('input' in u && typeof u.input === 'number') {
    const x = u as UsoModelo
    return x.input + x.output + x.cacheRead + x.cacheWrite <= 0 && x.custo <= 0
  }
  return Object.values(u as UsoPorModelo).every((x) => vazio(x))
}

export function somar(a: UsoModelo, b: UsoModelo): UsoModelo {
  return { input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite, custo: a.custo + b.custo }
}

const ZERO: UsoModelo = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, custo: 0 }

export function total(u: UsoPorModelo): UsoModelo {
  return Object.values(u).reduce(somar, ZERO)
}

/** "claude-opus-5-5[1m]" → "Opus 5.5" */
export function nomeModelo(id: string): string {
  const m = /(opus|sonnet|haiku|fable)[-_]?(\d+)?(?:[-_.](\d+))?/i.exec(id)
  if (!m) return id
  const nome = m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()
  return m[2] ? `${nome} ${m[2]}${m[3] && m[3].length <= 2 ? `.${m[3]}` : ''}` : nome
}

const ROTULO_TIPO: Record<GastoTipo, string> = {
  conversa: 'Conversas',
  worker: 'Workers',
  agente: 'Agentes automáticos',
  memoria: 'Memória ("Pronto, acabamos")',
  triagem: '"+" inteligente e títulos',
  outro: 'Outros'
}

/** Resume os registros de um perfil a partir de `desde` (ms). */
export function resumir(regs: RegistroGasto[], profileId: string, desde: number, maxItens = 12): ResumoGasto {
  const tipos = new Map<string, LinhaResumo>()
  const itens = new Map<string, LinhaResumo>()
  const modelos = new Map<string, LinhaResumo>()
  let tot = ZERO
  let vezes = 0
  const acc = (map: Map<string, LinhaResumo>, chave: string, base: Omit<LinhaResumo, 'uso' | 'vezes'>, uso: UsoModelo): void => {
    const l = map.get(chave) ?? { ...base, uso: ZERO, vezes: 0 }
    l.uso = somar(l.uso, uso)
    l.vezes++
    map.set(chave, l)
  }
  for (const r of regs) {
    if (r.profileId !== profileId || r.at < desde) continue
    const t = total(r.modelos)
    tot = somar(tot, t)
    vezes++
    acc(tipos, r.tipo, { chave: r.tipo, rotulo: ROTULO_TIPO[r.tipo] ?? r.tipo, tipo: r.tipo }, t)
    const chaveItem = r.conversationId ?? `tipo:${r.tipo}`
    acc(itens, chaveItem, { chave: chaveItem, rotulo: r.titulo || ROTULO_TIPO[r.tipo], tipo: r.tipo, conversationId: r.conversationId }, t)
    const item = itens.get(chaveItem)!
    if (r.titulo) item.rotulo = r.titulo // o título mais recente
    for (const [m, u] of Object.entries(r.modelos)) {
      const nome = nomeModelo(m)
      acc(modelos, nome, { chave: nome, rotulo: nome }, u)
    }
  }
  const ordem = (a: LinhaResumo, b: LinhaResumo): number => b.uso.custo - a.uso.custo || tokens(b.uso) - tokens(a.uso)
  return {
    desde,
    total: tot,
    vezes,
    porTipo: [...tipos.values()].sort(ordem),
    porItem: [...itens.values()].sort(ordem).slice(0, maxItens),
    porModelo: [...modelos.values()].sort(ordem)
  }
}

/** Tokens processados (entrada + saída + cache). */
export function tokens(u: UsoModelo): number {
  return u.input + u.output + u.cacheRead + u.cacheWrite
}

const mes = (at: number): string => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

/** Arquivo de registros por mês. Lê só os meses que interessam. */
export class GastoLog {
  private dir: string

  constructor(dir: string) {
    this.dir = dir
    mkdirSync(dir, { recursive: true })
  }

  add(r: RegistroGasto): void {
    if (vazio(r.modelos)) return
    try {
      appendFileSync(join(this.dir, `${mes(r.at)}.jsonl`), `${JSON.stringify(r)}\n`)
    } catch {
      // gasto é informativo: nunca derruba uma conversa
    }
  }

  ler(desde: number): RegistroGasto[] {
    if (!existsSync(this.dir)) return []
    const primeiro = mes(desde)
    const out: RegistroGasto[] = []
    for (const f of readdirSync(this.dir).filter((x) => /^\d{4}-\d{2}\.jsonl$/.test(x)).sort()) {
      if (f.slice(0, 7) < primeiro) continue
      for (const line of readFileSync(join(this.dir, f), 'utf8').split('\n')) {
        if (!line.trim()) continue
        try {
          const r = JSON.parse(line) as RegistroGasto
          if (r.at >= desde) out.push(r)
        } catch {
          // linha quebrada (app fechou no meio): ignora
        }
      }
    }
    return out
  }
}
