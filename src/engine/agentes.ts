// Agentes automáticos (SPEC seção 16): conversas que rodam sozinhas por horário.
// Cada agente é uma conversa do projeto fixo "Agentes" do perfil, com uma agenda:
// "a cada X minutos" (mínimo 5) ou "todo dia às HH:MM", opcionalmente só em dias úteis.
// Cada execução começa numa sessão nova do Claude Code e recebe a memória curta do agente;
// só incomoda o Paulo (esperando você + notificação) quando o agente chama avisar_paulo.
//
// As regras abaixo não dependem do resto do motor, para os testes rodarem com `node --test`.

export const MIN_INTERVALO = 5
/** Memória do agente entre execuções: curta de propósito. */
export const MAX_MEMORIA = 4000

import type { Agenda, Silencio } from '../renderer/src/api/types'
export type { Agenda, Silencio }

const HHMM = /^([01]?\d|2[0-3]):([0-5]\d)$/

export function parseHHMM(s: string | undefined): { h: number; m: number } | undefined {
  const r = s ? HHMM.exec(s.trim()) : null
  return r ? { h: Number(r[1]), m: Number(r[2]) } : undefined
}

const isWeekend = (d: Date): boolean => d.getDay() === 0 || d.getDay() === 6

/** Agenda válida? Devolve o problema em português, ou undefined. */
export function agendaProblem(a: Agenda): string | undefined {
  if (a.aCadaMin !== undefined && a.horario) return 'Escolha "a cada X minutos" ou "todo dia às", não os dois.'
  if (a.aCadaMin !== undefined) {
    if (!Number.isFinite(a.aCadaMin) || a.aCadaMin < MIN_INTERVALO) return `O intervalo mínimo é de ${MIN_INTERVALO} minutos.`
    if (a.aCadaMin > 7 * 24 * 60) return 'O intervalo máximo é de 7 dias.'
    return undefined
  }
  if (a.horario) return parseHHMM(a.horario) ? undefined : 'Horário inválido (use HH:MM).'
  return 'Diga quando o agente roda.'
}

/** Próxima execução depois de `after` (ms). */
export function nextRun(a: Agenda, after: number): number {
  if (a.horario) {
    const t = parseHHMM(a.horario)!
    const d = new Date(after)
    d.setSeconds(0, 0)
    d.setHours(t.h, t.m)
    if (d.getTime() <= after) d.setDate(d.getDate() + 1)
    while (a.diasUteis && isWeekend(d)) d.setDate(d.getDate() + 1)
    return d.getTime()
  }
  const step = Math.max(MIN_INTERVALO, a.aCadaMin ?? 60) * 60_000
  let next = after + step
  if (a.diasUteis) {
    const d = new Date(next)
    if (isWeekend(d)) {
      while (isWeekend(d)) d.setDate(d.getDate() + 1)
      d.setHours(0, 0, 0, 0)
      next = d.getTime()
    }
  }
  return next
}

/** O perfil está no horário de silêncio? (agentes rodam, mas não notificam) */
export function emSilencio(s: Silencio | undefined, now: number): boolean {
  if (!s) return false
  const d = new Date(now)
  if (s.fimDeSemana && isWeekend(d)) return true
  const ini = parseHHMM(s.inicio)
  const fim = parseHHMM(s.fim)
  if (!ini || !fim) return false
  const m = d.getHours() * 60 + d.getMinutes()
  const a = ini.h * 60 + ini.m
  const b = fim.h * 60 + fim.m
  if (a === b) return false
  return a < b ? m >= a && m < b : m >= a || m < b
}

/** "a cada 30 min", "todo dia às 08:30", "a cada 2 h · dias úteis" */
export function describeAgenda(a: Agenda): string {
  let s: string
  if (a.horario) s = `todo dia às ${a.horario}`
  else {
    const n = a.aCadaMin ?? 60
    s = n % 1440 === 0 ? `a cada ${n / 1440} dia${n === 1440 ? '' : 's'}` : n % 60 === 0 ? `a cada ${n / 60} h` : `a cada ${n} min`
  }
  return a.diasUteis ? `${s} · dias úteis` : s
}

/** "às 14:30", "amanhã às 08:00", "seg às 08:00" */
export function whenShort(at: number, now: number): string {
  const d = new Date(at)
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const diff = Math.round((day(d) - day(new Date(now))) / 86_400_000)
  if (diff <= 0) return `às ${hm}`
  if (diff === 1) return `amanhã às ${hm}`
  return `${['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][d.getDay()]} às ${hm}`
}

/** O que vai para o Claude em cada execução. */
export function runPrompt(nome: string, instrucoes: string, memoria: string | undefined, agora: string, checagem?: string): string {
  return [
    `[Execução automática do agente "${nome}" · ${agora}]`,
    '',
    instrucoes.trim(),
    '',
    ...(checagem ? [checagem, ''] : []),
    'O que você guardou das execuções anteriores (sua memória):',
    memoria?.trim() ? memoria.trim() : '(nada ainda: esta é a primeira execução ou a memória está vazia)',
    '',
    'Como trabalhar:',
    '- Você roda sozinho, sem o Paulo olhando. Faça o que as instruções pedem e só leia/consulte o que for preciso.',
    '- Se encontrar algo que o Paulo precisa saber, chame a ferramenta avisar_paulo com um resumo curto. Sem novidade, NÃO chame: ele não será incomodado.',
    '- No fim, atualize a sua memória com guardar_memoria_agente (o que já viu, para não avisar de novo). Seja breve.',
    '- Termine com uma linha curta dizendo o que encontrou.'
  ].join('\n')
}
