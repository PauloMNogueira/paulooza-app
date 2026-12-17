import type { ReactElement } from 'react'
import { Circle, CircleCheck, CircleDot, CirclePause } from 'lucide-react'
import type { Status } from '@/api'

export const STATUS_LABEL: Record<Status, string> = {
  trabalhando: 'Trabalhando',
  esperando: 'Esperando você',
  pausado: 'Pausado por limite de uso',
  parado: 'Parado',
  concluido: 'Concluído'
}

/** "volta às 14h", "volta amanhã às 9h", "volta seg às 10h59". */
export const voltaTexto = (voltaAs: string): string => (/^\d/.test(voltaAs) ? `volta às ${voltaAs}` : `volta ${voltaAs}`)

/** Indicador de status: ícone, nunca emoji. "Trabalhando" é animado. */
export function StatusIcon({ status, size = 14 }: { status: Status; size?: number }): ReactElement {
  const title = STATUS_LABEL[status]
  switch (status) {
    case 'trabalhando':
      return (
        <span className="status status-working" title={title} style={{ width: size, height: size }}>
          <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
            <circle cx="8" cy="8" r="6" className="track" />
            <circle cx="8" cy="8" r="6" className="arc" />
          </svg>
        </span>
      )
    case 'esperando':
      return <CircleDot className="status status-waiting" size={size} strokeWidth={2.4} aria-label={title} />
    case 'pausado':
      return <CirclePause className="status status-paused" size={size} strokeWidth={2} aria-label={title} />
    case 'concluido':
      return <CircleCheck className="status status-done" size={size} strokeWidth={2} aria-label={title} />
    default:
      return <Circle className="status status-idle" size={size} strokeWidth={2} aria-label={title} />
  }
}
