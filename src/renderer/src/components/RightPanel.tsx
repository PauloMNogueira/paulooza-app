// Painel da direita (⌘J): o terminal da conversa e os arquivos markdown abertos, em abas
// (SPEC seções 12 e 17b, item 2b). As abas ficam montadas: trocar de aba não perde o shell nem
// o que estava sendo editado.
import { useCallback, useEffect, useRef, useState, type Dispatch, type ReactElement, type SetStateAction, type PointerEvent as RPointerEvent } from 'react'
import { FileText, Plus, SquareTerminal, X } from 'lucide-react'
import { useClient } from '@/api'
import { TerminalView, type Estado } from './Terminal'
import { MarkdownEditor, type ArquivoAberto } from './MarkdownEditor'

const WIDTH_KEY = 'paulooza.terminal.largura'
const MIN_WIDTH = 320

export const ABA_TERMINAL = 'terminal'

const nomeDe = (caminho: string): string => caminho.split('/').filter(Boolean).pop() ?? caminho

export function RightPanel({
  conversationId,
  pasta,
  arquivos,
  aba,
  onAba,
  onFecharArquivo,
  onAbrirArquivo,
  onClose
}: {
  /** Conversa ou worker aberto (terminal e lista de arquivos). */
  conversationId?: string
  pasta?: string
  arquivos: ArquivoAberto[]
  /** ABA_TERMINAL ou a chave de um arquivo. */
  aba: string
  onAba: (aba: string) => void
  onFecharArquivo: (key: string) => void
  onAbrirArquivo: (caminho: string) => void
  onClose: () => void
}): ReactElement {
  const panelRef = useRef<HTMLElement>(null)
  const [width, setWidth] = useState(() => Number(localStorage.getItem(WIDTH_KEY)) || 460)
  const [term, setTerm] = useState<{ label?: string; cwd?: string; estado: Estado }>({ estado: 'conectando' })
  const [sujos, setSujos] = useState<Record<string, boolean>>({})
  const [completos, setCompletos] = useState<Record<string, string>>({})
  const [menu, setMenu] = useState(false)

  const ativo = aba === ABA_TERMINAL || !arquivos.some((a) => a.key === aba) ? ABA_TERMINAL : aba
  const arquivoAtivo = arquivos.find((a) => a.key === ativo)

  const startResize = (e: RPointerEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const startX = e.clientX
    const startW = panelRef.current?.offsetWidth ?? width
    const max = Math.max(MIN_WIDTH, Math.round(window.innerWidth * 0.6))
    let last = startW
    const move = (ev: PointerEvent): void => {
      last = Math.min(max, Math.max(MIN_WIDTH, startW + (startX - ev.clientX)))
      setWidth(last)
    }
    const up = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      document.body.classList.remove('resizing-x')
      localStorage.setItem(WIDTH_KEY, String(last))
    }
    document.body.classList.add('resizing-x')
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const fechar = (key: string): void => {
    if (sujos[key] && !window.confirm('Fechar sem salvar? As mudanças neste arquivo se perdem.')) return
    setSujos(({ [key]: _, ...r }) => r)
    onFecharArquivo(key)
  }

  const subtitulo = arquivoAtivo
    ? (completos[arquivoAtivo.key] ?? arquivoAtivo.caminho).replace(/^\/Users\/[^/]+/, '~')
    : term.label

  return (
    <aside className="term-panel" aria-label="Painel da direita" ref={panelRef} style={{ width }}>
      <div className="terminal-resize" onPointerDown={startResize} title="Arraste para mudar a largura" />
      <header className="terminal-head rp-head">
        <div className="rp-abas" role="tablist">
          <button role="tab" aria-selected={ativo === ABA_TERMINAL} className={`rp-aba ${ativo === ABA_TERMINAL ? 'on' : ''}`} onClick={() => onAba(ABA_TERMINAL)}>
            <SquareTerminal size={14} />
            <span>Terminal</span>
          </button>
          {arquivos.map((a) => (
            <div key={a.key} className={`rp-aba ${ativo === a.key ? 'on' : ''}`} title={completos[a.key] ?? a.caminho}>
              <button role="tab" aria-selected={ativo === a.key} className="rp-aba-nome" onClick={() => onAba(a.key)}>
                <FileText size={14} />
                <span>{nomeDe(a.caminho)}</span>
                {sujos[a.key] && <span className="rp-sujo" aria-label="não salvo" />}
              </button>
              <button className="rp-aba-x" aria-label={`Fechar ${nomeDe(a.caminho)}`} onClick={() => fechar(a.key)}>
                <X size={12} />
              </button>
            </div>
          ))}
          <div className="rp-mais">
            <button
              className="icon-btn"
              title="Abrir um arquivo markdown da conversa"
              aria-label="Abrir arquivo"
              disabled={!conversationId}
              onClick={() => setMenu((m) => !m)}
            >
              <Plus size={14} />
            </button>
          </div>
        </div>
        <button className="icon-btn" onClick={onClose} title="Fechar (⌘J)" aria-label="Fechar painel">
          <X size={15} />
        </button>
      </header>
      {menu && conversationId && (
        <MenuArquivos
          conversationId={conversationId}
          onEscolher={(c) => {
            setMenu(false)
            onAbrirArquivo(c)
          }}
          onFechar={() => setMenu(false)}
        />
      )}
      <div className="rp-sub muted" title={arquivoAtivo ? completos[arquivoAtivo.key] : term.cwd}>
        {subtitulo ?? pasta ?? ''}
        {!arquivoAtivo && conversationId && term.estado === 'conectando' && <span className="terminal-state"> · abrindo…</span>}
      </div>
      <div className="rp-corpo" hidden={ativo !== ABA_TERMINAL}>
        <TerminalView conversationId={conversationId} pasta={pasta} onInfo={setTerm} />
      </div>
      {arquivos.map((a) => (
        <div key={a.key} className="rp-corpo" hidden={ativo !== a.key}>
          <MarkdownEditor
            arquivo={a}
            visivel={ativo === a.key}
            onDirty={dirtyFor(setSujos, a.key)}
            onCaminho={(full) => setCompletos((c) => (c[a.key] === full ? c : { ...c, [a.key]: full }))}
          />
        </div>
      ))}
    </aside>
  )
}

// Callback estável por aba (o editor chama a cada mudança de "sujo").
const dirtyCache = new Map<string, (d: boolean) => void>()
function dirtyFor(set: Dispatch<SetStateAction<Record<string, boolean>>>, key: string): (d: boolean) => void {
  let fn = dirtyCache.get(key)
  if (!fn) {
    fn = (d: boolean) => set((s) => (!!s[key] === d ? s : { ...s, [key]: d }))
    dirtyCache.set(key, fn)
  }
  return fn
}

function MenuArquivos({
  conversationId,
  onEscolher,
  onFechar
}: {
  conversationId: string
  onEscolher: (caminho: string) => void
  onFechar: () => void
}): ReactElement {
  const client = useClient()
  const [lista, setLista] = useState<string[]>()
  const [pasta, setPasta] = useState<string | null>(null)
  const [filtro, setFiltro] = useState('')
  const [erro, setErro] = useState<string>()
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    client
      .listMarkdown(conversationId)
      .then((r) => {
        setLista(r.arquivos)
        setPasta(r.pasta)
      })
      .catch((e: unknown) => setErro(e instanceof Error ? e.message : String(e)))
  }, [client, conversationId])

  const fora = useCallback(
    (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as Element).closest?.('.rp-mais')) onFechar()
    },
    [onFechar]
  )
  useEffect(() => {
    window.addEventListener('mousedown', fora)
    return () => window.removeEventListener('mousedown', fora)
  }, [fora])

  const f = filtro.trim().toLowerCase()
  const vistos = (lista ?? []).filter((c) => !f || c.toLowerCase().includes(f)).slice(0, 60)
  const digitouCaminho = /\.(md|markdown|mdx|txt)$/i.test(filtro.trim())

  return (
    <div className="rp-menu" ref={ref}>
      <input
        className="input"
        autoFocus
        placeholder={pasta ? 'Filtrar ou digitar um caminho…' : 'Caminho completo do arquivo…'}
        value={filtro}
        onChange={(e) => setFiltro(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onFechar()
          if (e.key === 'Enter') {
            if (vistos[0]) onEscolher(vistos[0])
            else if (digitouCaminho) onEscolher(filtro.trim())
          }
        }}
      />
      {erro && <p className="form-error">{erro}</p>}
      {!lista && !erro && <p className="muted rp-menu-vazio">Procurando…</p>}
      {lista && !vistos.length && (
        <p className="muted rp-menu-vazio">{digitouCaminho ? 'Enter abre esse caminho.' : pasta ? 'Nenhum markdown aqui.' : 'Esta conversa ainda não tem pasta.'}</p>
      )}
      <ul>
        {vistos.map((c) => (
          <li key={c}>
            <button onClick={() => onEscolher(c)} title={c}>
              <FileText size={13} />
              <span>{c}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}
