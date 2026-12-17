// Navegação lateral dos quadros (Jira e Painel do projeto):
//   espaço + roda (ou trackpad na vertical) e shift + roda: rola o quadro para os lados;
//   espaço + arrastar: arrasta o quadro (mãozinha, como no Figma);
//   trackpad na horizontal: rolagem normal do navegador.
// O espaço só vale com o foco fora de campos editáveis (formulários, caixa de texto).
import { useEffect, useState } from 'react'

/** O alvo do teclado é um campo onde o espaço é texto. */
export function isEditable(el: unknown): boolean {
  if (!el || typeof el !== 'object') return false
  const e = el as { tagName?: string; isContentEditable?: boolean; type?: string; closest?: (s: string) => unknown }
  if (e.isContentEditable) return true
  const tag = (e.tagName ?? '').toUpperCase()
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true
  if (tag === 'INPUT') return !['button', 'submit', 'reset', 'checkbox', 'radio', 'range', 'color', 'file'].includes((e.type ?? 'text').toLowerCase())
  return false
}

/**
 * Quanto rolar para os lados numa roda/trackpad. undefined = deixa o navegador rolar normal
 * (trackpad na horizontal, ou roda sem espaço/shift).
 */
export function wheelToHorizontal(ev: { deltaX: number; deltaY: number; shiftKey: boolean; deltaMode?: number }, space: boolean): number | undefined {
  if (!space && !ev.shiftKey) return undefined
  // Gesto mais horizontal que vertical: já é rolagem lateral (o macOS converte shift + roda).
  if (Math.abs(ev.deltaX) >= Math.abs(ev.deltaY)) return undefined
  const unit = ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 400 : 1 // linhas ou páginas
  return ev.deltaY * unit
}

const DICA_KEY = 'paulooza.dica-quadro.v1'

/**
 * Liga a navegação no elemento rolável do quadro (passe `ref` como ref dele). Devolve o estado
 * para o cursor (mãozinha) e para a dica da primeira vez.
 */
export function useBoardPan(): { ref: (el: HTMLElement | null) => void; ready: boolean; panning: boolean; dica: boolean } {
  const [el, ref] = useState<HTMLElement | null>(null)
  const [space, setSpace] = useState(false)
  const [panning, setPanning] = useState(false)
  const [overflow, setOverflow] = useState(false)
  const [dica, setDica] = useState(() => {
    try {
      return localStorage.getItem(DICA_KEY) !== '1'
    } catch {
      return true
    }
  })

  useEffect(() => {
    if (!el) return
    let spaceDown = false
    let drag: { id: number; x: number; y: number; left: number; top: number } | undefined
    const used = (): void => {
      setDica(false)
      try {
        localStorage.setItem(DICA_KEY, '1')
      } catch {
        /* sem armazenamento */
      }
    }
    const blocked = (target: EventTarget | null): boolean => isEditable(target) || !!document.querySelector('.modal')
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.code !== 'Space' && e.key !== ' ') return
      if (blocked(e.target) || e.metaKey || e.ctrlKey || e.altKey) return
      e.preventDefault() // não rola a página nem aperta o botão em foco
      if (!spaceDown) {
        spaceDown = true
        setSpace(true)
      }
    }
    const release = (): void => {
      spaceDown = false
      setSpace(false)
    }
    const onKeyUp = (e: KeyboardEvent): void => {
      if (e.code === 'Space' || e.key === ' ') release()
    }
    const onWheel = (e: WheelEvent): void => {
      const dx = wheelToHorizontal(e, spaceDown)
      if (dx === undefined) return
      e.preventDefault()
      el.scrollLeft += dx
      used()
    }
    // Captura: com o espaço apertado, o clique vira arrastar o quadro (e não arrastar o card).
    const onPointerDown = (e: PointerEvent): void => {
      if (!spaceDown || e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: el.scrollLeft, top: el.scrollTop }
      try {
        el.setPointerCapture(e.pointerId)
      } catch {
        /* ponteiro já solto */
      }
      setPanning(true)
      used()
    }
    const onPointerMove = (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id) return
      el.scrollLeft = drag.left - (e.clientX - drag.x)
      el.scrollTop = drag.top - (e.clientY - drag.y)
    }
    const onPointerUp = (e: PointerEvent): void => {
      if (!drag || e.pointerId !== drag.id) return
      try {
        el.releasePointerCapture(e.pointerId)
      } catch {
        /* ponteiro já solto */
      }
      drag = undefined
      setPanning(false)
    }
    const onClick = (e: MouseEvent): void => {
      if (spaceDown) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    const measure = (): void => setOverflow(el.scrollWidth > el.clientWidth + 1)
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    const mo = new MutationObserver(measure) // colunas e cards chegando
    mo.observe(el, { childList: true, subtree: true })
    measure()

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', release)
    el.addEventListener('wheel', onWheel, { passive: false })
    el.addEventListener('pointerdown', onPointerDown, { capture: true })
    el.addEventListener('pointermove', onPointerMove)
    el.addEventListener('pointerup', onPointerUp)
    el.addEventListener('pointercancel', onPointerUp)
    el.addEventListener('click', onClick, { capture: true })
    return () => {
      ro.disconnect()
      mo.disconnect()
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', release)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('pointerdown', onPointerDown, { capture: true })
      el.removeEventListener('pointermove', onPointerMove)
      el.removeEventListener('pointerup', onPointerUp)
      el.removeEventListener('pointercancel', onPointerUp)
      el.removeEventListener('click', onClick, { capture: true })
    }
  }, [el])

  return { ref, ready: space, panning, dica: dica && overflow }
}
