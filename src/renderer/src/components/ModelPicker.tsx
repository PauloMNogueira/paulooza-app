// Escolher o modelo do Claude na caixa de texto da conversa ou do worker.
// A lista vem da conta do perfil; a troca vale na hora (até no meio de uma resposta).
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { Check, ChevronDown, ChevronRight } from 'lucide-react'
import { useClient, type ModelOption, type PauloozaClient } from '@/api'

const lists = new Map<string, Promise<ModelOption[]>>()

function modelsFor(client: PauloozaClient, profileId: string): Promise<ModelOption[]> {
  let p = lists.get(profileId)
  if (!p) {
    p = client.listModels(profileId)
    p.catch(() => lists.delete(profileId))
    lists.set(profileId, p)
  }
  return p
}

/** Nome curto para o botão: "Sonnet 5.5"; sem escolha, o padrão da conta. */
export function shortModelName(options: ModelOption[] | undefined, value: string | undefined): string {
  const o = options?.find((x) => x.value === (value ?? ''))
  if (!o) return value || 'Modelo'
  if (!o.value) return /\((.*)\)/.exec(o.nome)?.[1] ?? 'Padrão'
  return o.nome
}

export function ModelPicker({
  profileId,
  conversationId,
  value,
  disabled
}: {
  profileId: string
  conversationId: string
  /** Modelo escolhido ("" ou undefined = padrão da conta). */
  value?: string
  disabled?: boolean
}): ReactElement | null {
  const client = useClient()
  const [options, setOptions] = useState<ModelOption[]>()
  const [open, setOpen] = useState(false)
  const [outros, setOutros] = useState(false)
  const [saving, setSaving] = useState(false)
  // Mostra a escolha na hora, antes de o motor confirmar.
  const [chosen, setChosen] = useState<string | undefined>(value)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => setChosen(value), [value, conversationId])

  useEffect(() => {
    let alive = true
    modelsFor(client, profileId)
      .then((l) => alive && setOptions(l))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [client, profileId])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent): void => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  if (!options?.length) return null
  const current = chosen ?? ''
  const main = options.filter((o) => !o.outro)
  const others = options.filter((o) => o.outro)
  const currentIsOther = others.some((o) => o.value === current)

  const pick = async (o: ModelOption): Promise<void> => {
    setOpen(false)
    if (o.value === current) return
    const before = chosen
    setChosen(o.value)
    setSaving(true)
    try {
      await client.setModel(conversationId, o.value)
    } catch {
      setChosen(before)
    } finally {
      setSaving(false)
    }
  }

  const item = (o: ModelOption, compact = false): ReactElement => (
    <button key={o.value || 'padrao'} role="menuitemradio" aria-checked={o.value === current} className="model-item" onClick={() => void pick(o)}>
      <span className="model-check">{o.value === current && <Check size={14} />}</span>
      <span className="model-text">
        <span className="model-name">{o.nome}</span>
        {!compact && o.descricao && <span className="model-desc">{o.descricao}</span>}
      </span>
    </button>
  )

  return (
    <div className="model-picker" ref={ref}>
      <button
        className={`model-chip ${open ? 'on' : ''}`}
        disabled={disabled}
        onClick={() => {
          setOutros(currentIsOther)
          setOpen((v) => !v)
        }}
        title="Modelo do Claude nesta conversa (vale na hora)"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        <span className={saving ? 'muted' : undefined}>{shortModelName(options, current)}</span>
        <ChevronDown size={13} />
      </button>
      {open && (
        <div className="model-menu" role="menu">
          {main.map((o) => item(o))}
          {others.length > 0 && (
            <>
              <button className="model-more" onClick={() => setOutros((v) => !v)} aria-expanded={outros}>
                <ChevronRight size={13} className={outros ? 'rot' : undefined} />
                Outros modelos
                <span className="muted">{others.length}</span>
              </button>
              {outros && <div className="model-others">{others.map((o) => item(o, true))}</div>}
            </>
          )}
        </div>
      )}
    </div>
  )
}
