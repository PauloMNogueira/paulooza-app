// Editor de markdown do painel da direita (SPEC seção 17b, item 2b): o Paulo lê formatado,
// ajusta e aprova coisas pequenas direto no arquivo, sem pedir ao Claude (não gasta tokens).
// Um worker pode estar escrevendo no mesmo arquivo: sem mudanças locais, a tela acompanha o
// disco sozinha; com mudanças, avisa e deixa escolher.
import { useCallback, useEffect, useRef, useState, type ReactElement, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { useClient } from '@/api'
import { alternarTarefa, caminhoRelativoA } from '@/markdown-tasks'

/** De quanto em quanto tempo confere se o arquivo mudou no disco (aba visível). */
const CONFERIR_A_CADA = 3000

export interface ArquivoAberto {
  /** Chave da aba: conversa + caminho pedido. */
  key: string
  conversationId: string
  caminho: string
}

export type ModoEditor = 'ver' | 'editar'

export function abrirArquivo(caminho: string, conversationId?: string): void {
  window.dispatchEvent(new CustomEvent('paulooza:abrir-arquivo', { detail: { caminho, conversationId } }))
}

export function MarkdownEditor({
  arquivo,
  visivel,
  onDirty,
  onCaminho
}: {
  arquivo: ArquivoAberto
  visivel: boolean
  /** Tem mudança não salva (a aba mostra um ponto). */
  onDirty: (dirty: boolean) => void
  /** Caminho completo, quando o motor responde. */
  onCaminho: (full: string) => void
}): ReactElement {
  const client = useClient()
  const [texto, setTexto] = useState('')
  const [salvo, setSalvo] = useState<string>()
  const [mtime, setMtime] = useState<number>()
  const [full, setFull] = useState<string>()
  const [modo, setModo] = useState<ModoEditor>('ver')
  const [erro, setErro] = useState<string>()
  const [disco, setDisco] = useState<{ texto: string; mtime: number }>()
  const [aviso, setAviso] = useState<string>()
  const [salvando, setSalvando] = useState(false)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const dirty = salvo !== undefined && texto !== salvo
  const estado = useRef({ dirty, mtime, salvo })
  estado.current = { dirty, mtime, salvo }

  useEffect(() => onDirty(dirty), [dirty, onDirty])

  // Abre.
  useEffect(() => {
    let vivo = true
    client
      .readFile(arquivo.conversationId, arquivo.caminho)
      .then((a) => {
        if (!vivo) return
        setTexto(a.texto)
        setSalvo(a.texto)
        setMtime(a.mtime)
        setFull(a.caminho)
        onCaminho(a.caminho)
      })
      .catch((e: unknown) => vivo && setErro(e instanceof Error ? e.message : String(e)))
    return () => {
      vivo = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, arquivo.conversationId, arquivo.caminho])

  // Acompanha o disco enquanto a aba está visível.
  useEffect(() => {
    if (!visivel || salvo === undefined) return
    const t = setInterval(() => {
      client
        .readFile(arquivo.conversationId, arquivo.caminho)
        .then((a) => {
          const s = estado.current
          if (s.mtime !== undefined && Math.abs(a.mtime - s.mtime) <= 1) return
          if (a.texto === s.salvo) {
            setMtime(a.mtime)
            return
          }
          if (s.dirty) setDisco({ texto: a.texto, mtime: a.mtime })
          else {
            setTexto(a.texto)
            setSalvo(a.texto)
            setMtime(a.mtime)
            setAviso(`Atualizado do disco às ${new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`)
          }
        })
        .catch(() => {
          /* some sozinho na próxima */
        })
    }, CONFERIR_A_CADA)
    return () => clearInterval(t)
  }, [client, visivel, salvo, arquivo.conversationId, arquivo.caminho])

  const salvar = useCallback(
    async (conteudo: string, forcar = false): Promise<void> => {
      setSalvando(true)
      setErro(undefined)
      try {
        const r = await client.saveFile(arquivo.conversationId, full ?? arquivo.caminho, conteudo, estado.current.mtime, forcar)
        setSalvo(conteudo)
        setMtime(r.mtime)
        setDisco(undefined)
        setAviso('Salvo.')
      } catch (e) {
        if ((e as { status?: number }).status === 409) {
          const a = await client.readFile(arquivo.conversationId, full ?? arquivo.caminho).catch(() => undefined)
          if (a) setDisco({ texto: a.texto, mtime: a.mtime })
        } else setErro(e instanceof Error ? e.message : String(e))
      } finally {
        setSalvando(false)
      }
    },
    [client, arquivo.conversationId, arquivo.caminho, full]
  )

  // ⌘S salva (só a aba visível).
  useEffect(() => {
    if (!visivel) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault()
        if (estado.current.dirty) void salvar(texto)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [visivel, salvar, texto])

  useEffect(() => {
    if (!aviso) return
    const t = setTimeout(() => setAviso(undefined), 2500)
    return () => clearTimeout(t)
  }, [aviso])

  useEffect(() => {
    if (modo === 'editar') areaRef.current?.focus()
  }, [modo])

  // Marcar uma tarefa (- [ ]) na leitura grava na hora, se não houver outra mudança pendente.
  const alternar = (indice: number): void => {
    const novo = alternarTarefa(texto, indice)
    if (novo === texto) return
    setTexto(novo)
    if (!dirty) void salvar(novo)
  }

  if (erro && salvo === undefined)
    return (
      <div className="md-editor">
        <p className="md-erro">{erro}</p>
      </div>
    )

  let tarefa = 0
  return (
    <div className="md-editor">
      <div className="md-toolbar">
        <div className="md-modos" role="tablist">
          <button role="tab" aria-selected={modo === 'ver'} className={modo === 'ver' ? 'on' : ''} onClick={() => setModo('ver')}>
            Ver
          </button>
          <button role="tab" aria-selected={modo === 'editar'} className={modo === 'editar' ? 'on' : ''} onClick={() => setModo('editar')}>
            Editar
          </button>
        </div>
        <span className="md-estado muted">{salvando ? 'Salvando…' : dirty ? 'Não salvo' : (aviso ?? '')}</span>
        <button className="btn btn-sm btn-primary" disabled={!dirty || salvando} onClick={() => void salvar(texto)} title="Salvar (⌘S)">
          Salvar
        </button>
      </div>
      {disco && (
        <div className="md-conflito">
          <span>O arquivo mudou no disco enquanto você editava.</span>
          <button
            className="btn btn-sm"
            onClick={() => {
              setTexto(disco.texto)
              setSalvo(disco.texto)
              setMtime(disco.mtime)
              setDisco(undefined)
            }}
          >
            Usar a do disco
          </button>
          <button className="btn btn-sm" onClick={() => void salvar(texto, true)}>
            Manter a minha
          </button>
        </div>
      )}
      {erro && <p className="md-erro">{erro}</p>}
      {salvo === undefined ? (
        <p className="muted md-carregando">Abrindo…</p>
      ) : modo === 'editar' ? (
        <textarea
          ref={areaRef}
          className="md-fonte"
          value={texto}
          spellCheck={false}
          onChange={(e) => setTexto(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Tab' && !e.shiftKey) {
              e.preventDefault()
              const el = e.currentTarget
              const { selectionStart: a, selectionEnd: b } = el
              const novo = `${texto.slice(0, a)}  ${texto.slice(b)}`
              setTexto(novo)
              requestAnimationFrame(() => el.setSelectionRange(a + 2, a + 2))
            }
          }}
        />
      ) : (
        <div className="md-leitura md" onDoubleClick={() => setModo('editar')}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            rehypePlugins={[[rehypeHighlight, { detect: false }]]}
            components={{
              input: ({ type, checked }) => {
                if (type !== 'checkbox') return <input type={type} />
                const i = tarefa++
                return <input type="checkbox" checked={!!checked} onChange={() => alternar(i)} title="Marcar (salva na hora)" />
              },
              a: ({ href, children }: { href?: string; children?: ReactNode }) => {
                const rel = href && full ? caminhoRelativoA(full, href) : undefined
                return rel ? (
                  <a
                    href={href}
                    onClick={(e) => {
                      e.preventDefault()
                      abrirArquivo(rel, arquivo.conversationId)
                    }}
                  >
                    {children}
                  </a>
                ) : (
                  <a href={href} target="_blank" rel="noreferrer">
                    {children}
                  </a>
                )
              }
            }}
          >
            {texto}
          </ReactMarkdown>
        </div>
      )}
    </div>
  )
}
