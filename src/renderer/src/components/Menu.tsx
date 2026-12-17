import { useEffect, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'

export interface MenuItem {
  label: string
  hint?: string
  icon?: ReactNode
  onSelect: () => void
}

/** Menu pequeno ancorado num botão. Fecha com Esc ou clique fora. */
export function Menu({
  anchor,
  items,
  onClose,
  align = 'right'
}: {
  anchor: HTMLElement | null
  items: MenuItem[]
  onClose: () => void
  /** Lado do botão em que o menu se alinha. */
  align?: 'left' | 'right'
}): ReactElement {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ top: 0, left: 0 })

  useLayoutEffect(() => {
    if (!anchor) return
    const r = anchor.getBoundingClientRect()
    const left = align === 'left' ? r.left - 8 : r.right - 240
    setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(left, window.innerWidth - 248)) })
  }, [anchor, align])

  useEffect(() => {
    ref.current?.querySelector('button')?.focus()
    const onDown = (e: MouseEvent): void => {
      if (ref.current?.contains(e.target as Node) || anchor?.contains(e.target as Node)) return
      onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [anchor, onClose])

  return (
    <div ref={ref} className="menu" role="menu" style={{ top: pos.top, left: pos.left }}>
      {items.map((it) => (
        <button
          key={`${it.label}-${items.indexOf(it)}`}
          role="menuitem"
          className="menu-item"
          onClick={() => {
            onClose()
            it.onSelect()
          }}
        >
          {it.icon}
          <span className="menu-label">{it.label}</span>
          {it.hint && <span className="menu-hint">{it.hint}</span>}
        </button>
      ))}
    </div>
  )
}
