import { useEffect, useState, type ReactElement } from 'react'
import { useClient, type AccountUsage, type Profile } from '@/api'

const EVERY = 60_000

/** "4h 25m", "20h", "1d 2h", "25m". */
export function faltaTexto(ts: number | undefined, now = Date.now()): string {
  if (!ts) return ''
  const min = Math.max(0, Math.round((ts - now) / 60_000))
  const d = Math.floor(min / 1440)
  const h = Math.floor((min % 1440) / 60)
  const m = min % 60
  if (d) return `${d}d ${h}h`
  if (h >= 10) return `${h}h` // "20h 44m" não cabe no rodapé
  if (h) return `${h}h ${m}m`
  return `${m}m`
}

const renova = (ts?: number): string =>
  ts ? new Date(ts).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' }) : '?'

/** Uso da conta do perfil no rodapé da lateral (janela de 5h · semana), como no Orca. */
export function UsageFooter({ profile }: { profile: Profile }): ReactElement | null {
  const client = useClient()
  const [usage, setUsage] = useState<AccountUsage>()
  const [, tick] = useState(0)
  const connected = profile.account.conectada

  useEffect(() => {
    if (connected === false) {
      setUsage(undefined)
      return
    }
    let alive = true
    const load = (): void => {
      client
        .getUsage(profile.id)
        .then((u) => alive && setUsage(u))
        .catch(() => {})
    }
    load()
    const t = setInterval(load, EVERY)
    return () => {
      alive = false
      clearInterval(t)
    }
  }, [client, profile.id, connected])

  // O "falta" anda mesmo entre as leituras.
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 30_000)
    return () => clearInterval(t)
  }, [])

  if (!usage?.disponivel || (!usage.cincoHoras && !usage.semana)) return null
  const five = usage.cincoHoras
  const week = usage.semana
  const level = Math.max(five?.pct ?? 0, week?.pct ?? 0)
  const tone = level >= 90 ? 'fail' : level >= 75 ? 'attention' : 'ok'
  const title = [
    five && `Janela de 5h: ${Math.round(five.pct)}% (renova ${renova(five.renovaEm)})`,
    week && `Semana: ${Math.round(week.pct)}% (renova ${renova(week.renovaEm)})`,
    `Conta ${profile.name}`
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <div className={`usage-footer tone-${tone}`} title={title} aria-label={title.replace(/\n/g, '. ')}>
      <span className="usage-footer-label">Usado</span>
      {five && (
        <span className="usage-footer-bar" aria-hidden="true">
          <span style={{ width: `${Math.min(100, five.pct)}%` }} />
        </span>
      )}
      <span className="usage-footer-text">
        {five && (
          <>
            <b>{Math.round(five.pct)}%</b> {faltaTexto(five.renovaEm)}
          </>
        )}
        {five && week && <span className="usage-footer-sep"> · </span>}
        {week && (
          <>
            <b>{Math.round(week.pct)}%</b> {faltaTexto(week.renovaEm)}
          </>
        )}
      </span>
    </div>
  )
}
