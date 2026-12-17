// Lembretes (SPEC seção 10): "num horário" ou "a cada X minutos até tal hora".
// Na hora, o app acorda a conversa que criou o lembrete e manda o pedido para o Claude.
// Sem gatilhos por evento (v2).
//
// As regras (nextFire, onStartup, describe) não dependem do resto do motor, para os testes
// rodarem com `node --test`. O agendamento usa um único timer para o próximo lembrete.

export interface Reminder {
  id: string
  conversationId: string
  /** O que fazer na hora (vai para o Claude). */
  pedido: string
  /** Próximo disparo (ms). */
  quando: number
  /** Repetição: a cada X minutos… */
  aCadaMin?: number
  /** …até esta hora (ms). Sem "até": repete até cancelar. */
  ate?: number
  criadoEm: number
  disparos: number
  ultimo?: number
}

/** Menor intervalo aceito na repetição. */
export const MIN_EVERY = 5
/** Lembrete perdido com o app fechado: ainda dispara se atrasou até isto. */
const LATE_OK = 12 * 3600_000

/** Próximo disparo depois de `after`, ou undefined se acabou. */
export function nextFire(r: Pick<Reminder, 'quando' | 'aCadaMin' | 'ate'>, after: number): number | undefined {
  if (!r.aCadaMin) return undefined
  const step = r.aCadaMin * 60_000
  const n = Math.max(1, Math.floor((after - r.quando) / step) + 1)
  const next = r.quando + n * step
  return r.ate !== undefined && next > r.ate ? undefined : next
}

/**
 * Ao abrir o app: o que fazer com um lembrete cuja hora passou com o app fechado.
 *   'disparar': atrasou pouco, dispara agora (avisando o atraso);
 *   'pular': repetição: pula para o próximo horário futuro (não dispara os perdidos);
 *   'acabou': perdeu demais (ou a repetição já terminou): sai da lista.
 */
export function onStartup(r: Reminder, now: number): { acao: 'disparar' } | { acao: 'pular'; quando: number } | { acao: 'acabou' } | { acao: 'esperar' } {
  if (r.quando > now) return { acao: 'esperar' }
  if (r.aCadaMin) {
    const next = nextFire(r, now)
    if (now - r.quando <= r.aCadaMin * 60_000) return { acao: 'disparar' }
    return next ? { acao: 'pular', quando: next } : { acao: 'acabou' }
  }
  return now - r.quando <= LATE_OK ? { acao: 'disparar' } : { acao: 'acabou' }
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

/** "hoje às 18h", "amanhã às 9h30", "sex às 8h", "20/12 às 8h". */
export function whenLabel(ts: number, now = Date.now()): string {
  const d = new Date(ts)
  const hour = `${d.getHours()}h${d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : ''}`
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(d) - day(new Date(now))) / 86400000)
  if (days === 0) return `hoje às ${hour}`
  if (days === 1) return `amanhã às ${hour}`
  if (days > 1 && days < 7) return `${WEEKDAYS[d.getDay()]} às ${hour}`
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')} às ${hour}`
}

/** "hoje às 18h", "a cada 30 min, de hoje às 9h até hoje às 12h", "a cada 60 min (próximo hoje às 10h)". */
export function describe(r: Pick<Reminder, 'quando' | 'aCadaMin' | 'ate'>, now = Date.now()): string {
  if (!r.aCadaMin) return whenLabel(r.quando, now)
  const every = r.aCadaMin % 60 === 0 ? `a cada ${r.aCadaMin / 60}h` : `a cada ${r.aCadaMin} min`
  return r.ate !== undefined
    ? `${every}, próximo ${whenLabel(r.quando, now)}, até ${whenLabel(r.ate, now)}`
    : `${every}, próximo ${whenLabel(r.quando, now)}`
}

/**
 * Valida o pedido de lembrete vindo do Claude.
 * quando: data e hora ISO 8601 (com fuso; sem fuso vale o horário do Mac) ou minutos a partir de agora.
 */
export function parseReminderInput(
  input: { pedido?: string; quando?: string; em_minutos?: number; a_cada_minutos?: number; ate?: string },
  now = Date.now()
): Pick<Reminder, 'pedido' | 'quando' | 'aCadaMin' | 'ate'> {
  const pedido = (input.pedido ?? '').trim()
  if (!pedido) throw new Error('Diga o que fazer na hora (pedido).')
  let quando: number
  if (typeof input.em_minutos === 'number') {
    if (!(input.em_minutos >= 1)) throw new Error('em_minutos precisa ser 1 ou mais.')
    quando = now + Math.round(input.em_minutos) * 60_000
  } else if (input.quando) {
    quando = Date.parse(input.quando)
    if (!Number.isFinite(quando)) throw new Error(`Não entendi a data "${input.quando}". Use ISO 8601, ex.: 2026-12-06T18:00:00-03:00.`)
  } else if (input.a_cada_minutos) {
    quando = now + Math.round(input.a_cada_minutos) * 60_000
  } else throw new Error('Diga quando: "quando" (data e hora) ou "em_minutos".')
  if (quando < now - 60_000) throw new Error(`Esse horário já passou (${whenLabel(quando, now)}).`)
  quando = Math.max(quando, now)
  let aCadaMin: number | undefined
  let ate: number | undefined
  if (input.a_cada_minutos !== undefined) {
    aCadaMin = Math.round(input.a_cada_minutos)
    if (!(aCadaMin >= MIN_EVERY)) throw new Error(`A repetição precisa ser de ${MIN_EVERY} minutos ou mais.`)
  }
  if (input.ate) {
    if (!aCadaMin) throw new Error('"ate" só vale com "a_cada_minutos".')
    ate = Date.parse(input.ate)
    if (!Number.isFinite(ate)) throw new Error(`Não entendi a data "${input.ate}".`)
    if (ate <= quando) throw new Error('"ate" precisa ser depois do primeiro disparo.')
  }
  return { pedido, quando, aCadaMin, ate }
}

/** Agenda: um timer para o próximo lembrete; ao disparar, chama `fire` e reagenda. */
export class ReminderClock {
  private timer?: NodeJS.Timeout
  private list: () => Reminder[]
  private fire: (r: Reminder, previsto: number, atrasado: boolean) => void
  private save: () => void

  constructor(opts: { list: () => Reminder[]; fire: (r: Reminder, previsto: number, atrasado: boolean) => void; save: () => void }) {
    this.list = opts.list
    this.fire = opts.fire
    this.save = opts.save
  }

  /** Ao abrir o app: dispara os perdidos (pouco atraso), pula ou tira os outros. */
  start(remove: (id: string) => void, now = Date.now()): void {
    for (const r of [...this.list()]) {
      const s = onStartup(r, now)
      // Só conta como atrasado (e avisa) se passou de 2 minutos.
      if (s.acao === 'disparar') this.run(r, now - r.quando > 120_000, remove, now)
      else if (s.acao === 'pular') r.quando = s.quando
      else if (s.acao === 'acabou') remove(r.id)
    }
    this.save()
    this.schedule(remove)
  }

  schedule(remove: (id: string) => void): void {
    clearTimeout(this.timer)
    const next = this.list().reduce<Reminder | undefined>((a, r) => (!a || r.quando < a.quando ? r : a), undefined)
    if (!next) return
    const wait = Math.min(Math.max(next.quando - Date.now(), 0), 2 ** 31 - 1)
    this.timer = setTimeout(() => {
      const now = Date.now()
      for (const r of [...this.list()]) if (r.quando <= now + 500) this.run(r, false, remove, now)
      this.save()
      this.schedule(remove)
    }, wait)
  }

  private run(r: Reminder, atrasado: boolean, remove: (id: string) => void, now: number): void {
    const previsto = r.quando
    r.disparos++
    r.ultimo = now
    const next = nextFire(r, now)
    if (next) r.quando = next
    else remove(r.id)
    try {
      this.fire(r, previsto, atrasado)
    } catch {
      /* a conversa sumiu: o lembrete já saiu ou segue */
    }
  }

  stop(): void {
    clearTimeout(this.timer)
  }
}
