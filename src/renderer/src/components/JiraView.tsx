// Painel do Jira (SPEC seção 15, perfil Trabalho): os cards do Paulo em quadro, mudar de coluna
// por menu ou arrastando (sempre com confirmação e os campos obrigatórios), e abrir uma conversa
// já com o contexto do card. O acesso é o MCP oficial da Atlassian (login OAuth no navegador).
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react'
import { DndContext, PointerSensor, useDraggable, useDroppable, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core'
import {
  ArrowRight,
  ChevronDown,
  ChevronUp,
  ChevronsDown,
  ChevronsUp,
  CircleAlert,
  Equal,
  ExternalLink,
  LogIn,
  LogOut,
  MessageSquarePlus,
  MoreHorizontal,
  RefreshCw,
  SquareKanban
} from 'lucide-react'
import {
  useClient,
  type JiraBoard,
  type JiraCard,
  type JiraField,
  type JiraStatus,
  type JiraTransition
} from '@/api'
import { Blob, type Variant } from '@/identity'
import { useBoardPan } from '@/board-pan'
import { Modal } from './Dialogs'
import { Menu } from './Menu'
import { StatusIcon } from './StatusIcon'
import { TopBar } from './Views'

/** De quanto em quanto tempo o quadro atualiza sozinho enquanto está aberto. */
const AUTO_REFRESH = 3 * 60_000

/** Status da conexão com o Jira, ao vivo. */
export function useJiraStatus(): [JiraStatus | undefined, () => void] {
  const client = useClient()
  const [status, setStatus] = useState<JiraStatus>()
  const load = useCallback(() => {
    client
      .getJira()
      .then(setStatus)
      .catch(() => {})
  }, [client])
  useEffect(() => {
    load()
    return client.subscribe((ev) => {
      if (ev.type === 'jira.changed' || (ev.type === 'connection' && ev.state === 'conectado')) load()
    })
  }, [client, load])
  return [status, load]
}

// ---------- conectar (tela do perfil Trabalho) ----------

export function JiraConnect({ status }: { status: JiraStatus | undefined }): ReactElement {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const act = async (fn: () => Promise<unknown>): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
    }
  }
  const on = !!status?.conectado
  return (
    <div className={`account-card jira-connect ${on ? 'is-on' : ''}`}>
      <div className="account-main">
        <span className="account-avatar" aria-hidden="true">
          <SquareKanban size={16} />
        </span>
        <div className="account-who">
          {!status ? (
            <span className="account-email muted">Verificando…</span>
          ) : on ? (
            <>
              <span className="account-email">{status.site}</span>
              <span className="account-sub">{[status.usuario, status.email].filter(Boolean).join(' · ') || 'Conectado'}</span>
            </>
          ) : (
            <>
              <span className="account-email">Jira não conectado</span>
              <span className="account-sub">Pelo MCP oficial da Atlassian: você entra uma vez no navegador.</span>
            </>
          )}
        </div>
        <div className="account-actions">
          {on ? (
            <button className="btn" disabled={busy} onClick={() => void act(() => client.disconnectJira())}>
              <LogOut size={14} /> Desconectar
            </button>
          ) : (
            !status?.conectando && (
              <button className="btn btn-primary" disabled={busy || !status} onClick={() => void act(() => client.connectJira())}>
                <LogIn size={14} /> Conectar Jira
              </button>
            )
          )}
        </div>
      </div>
      {status?.conectando && (
        <div className="account-login">
          <StatusIcon status="trabalhando" size={14} />
          <div>
            <p>
              Abrimos o navegador no login da Atlassian. Entre com a conta do trabalho e autorize o Paulooza; esta tela
              atualiza sozinha.
            </p>
            <p className="account-login-links">
              {status.linkLogin && (
                <a href={status.linkLogin} target="_blank" rel="noreferrer">
                  <ExternalLink size={12} /> O navegador não abriu? Abrir o login
                </a>
              )}
              <button className="link-btn" onClick={() => void client.cancelJira()}>
                Cancelar
              </button>
            </p>
          </div>
        </div>
      )}
      {(error || status?.erro) && (
        <p className="form-error account-error">
          <CircleAlert size={13} /> {error ?? status?.erro}
        </p>
      )}
      <p className="account-note">
        {on
          ? 'O mesmo acesso vale para o Painel do Jira e para as conversas e workers do Trabalho. A credencial fica no Keychain do Mac.'
          : 'O app nunca pede token, senha ou chave. A credencial fica no Keychain do Mac, com o nome do Paulooza.'}
      </p>
    </div>
  )
}

// ---------- quadro ----------

const PRIORIDADE: Record<string, { label: string; icon: ReactElement; tone: string }> = {
  highest: { label: 'Mais alta', icon: <ChevronsUp size={13} />, tone: 'p-alta' },
  high: { label: 'Alta', icon: <ChevronUp size={13} />, tone: 'p-alta' },
  medium: { label: 'Média', icon: <Equal size={13} />, tone: 'p-media' },
  low: { label: 'Baixa', icon: <ChevronDown size={13} />, tone: 'p-baixa' },
  lowest: { label: 'Mais baixa', icon: <ChevronsDown size={13} />, tone: 'p-baixa' }
}
const prioridade = (p?: string): { label: string; icon: ReactElement; tone: string } | undefined =>
  p ? (PRIORIDADE[p.toLowerCase()] ?? { label: p, icon: <Equal size={13} />, tone: 'p-media' }) : undefined

type Moving = { card: JiraCard; para?: string }

export function JiraView({
  variant,
  status,
  onOpenConversation,
  terminalOpen,
  onToggleTerminal
}: {
  variant: Variant
  status: JiraStatus | undefined
  onOpenConversation: (conversationId: string) => void
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  const client = useClient()
  const [board, setBoard] = useState<JiraBoard>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const [moving, setMoving] = useState<Moving>()
  const [opening, setOpening] = useState<string>()
  const connected = !!status?.conectado
  const seq = useRef(0)
  const pan = useBoardPan()

  const load = useCallback(
    (novo: boolean) => {
      const my = ++seq.current
      setLoading(true)
      client
        .getJiraBoard(novo)
        .then((b) => {
          if (my !== seq.current) return
          setBoard(b)
          setError(undefined)
        })
        .catch((e: unknown) => my === seq.current && setError(e instanceof Error ? e.message : String(e)))
        .finally(() => my === seq.current && setLoading(false))
    },
    [client]
  )

  // Ao abrir, a cada poucos minutos enquanto a tela está aberta, e quando um card muda.
  const filtroKey = status?.projetos.join(',') ?? ''
  useEffect(() => {
    if (!connected) return
    load(false)
    const t = setInterval(() => load(true), AUTO_REFRESH)
    const off = client.subscribe((ev) => {
      if (ev.type === 'jira.changed') load(false)
    })
    return () => {
      clearInterval(t)
      off()
    }
  }, [client, connected, load, filtroKey])

  const openConversation = async (card: JiraCard): Promise<void> => {
    setOpening(card.key)
    setError(undefined)
    try {
      const r = await client.openJiraConversation(card.key)
      onOpenConversation(r.conversation.id)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setOpening(undefined)
    }
  }

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }))
  const onDragEnd = (e: DragEndEvent): void => {
    const card = e.active.data.current?.card as JiraCard | undefined
    const para = e.over?.data.current?.status as string | undefined
    if (!card || !para || para.toLowerCase() === card.status.toLowerCase()) return
    setMoving({ card, para }) // nada vai ao Jira sem a confirmação no formulário
  }

  const toggleProjeto = (p: string | null): void => {
    const cur = status?.projetos ?? []
    const next = p === null ? [] : cur.includes(p) ? cur.filter((x) => x !== p) : [...cur, p]
    void client.setJiraFilter(next).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }

  return (
    <main className="center">
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <div className="title-block">
          <span className="conv-title">Jira</span>
          <span className="conv-sub">{connected ? `Meus cards · ${status?.site}` : 'Painel do Jira'}</span>
        </div>
        {connected && (
          <>
            <span className="topbar-status">{loading ? 'atualizando…' : `atualizado às ${board?.atualizadoAs ?? '--:--'}`}</span>
            <button className="icon-btn" title="Atualizar agora" aria-label="Atualizar agora" disabled={loading} onClick={() => load(true)}>
              <RefreshCw size={15} className={loading ? 'spin' : undefined} />
            </button>
          </>
        )}
      </TopBar>
      <div className={`painel ${connected ? 'board-screen' : ''}`}>
        {!connected ? (
          <div className="painel-inner jira-off">
            <span className="jira-off-mark" aria-hidden="true">
              <Blob kind={variant.blob} seed={21} color="var(--accent)" className="jira-off-blob" drops={false} />
              <SquareKanban size={26} className="jira-off-icon" />
            </span>
            <h1 className="display-title">Seus cards do Jira</h1>
            <p className="section-help">
              Conecte o Jira uma vez e os cards atribuídos a você aparecem aqui, por coluna. Dá para mudar de coluna e abrir
              uma conversa sobre qualquer card.
            </p>
            <JiraConnect status={status} />
          </div>
        ) : (
          <>
            <div className="board-head">
            {board && board.projetos.length > 1 && (
              <section className="painel-section jira-filters" aria-label="Filtrar por projeto">
                <button className={`chip chip-btn ${board.filtro.length === 0 ? 'on' : ''}`} onClick={() => toggleProjeto(null)}>
                  Todos
                </button>
                {board.projetos.map((p) => (
                  <button key={p} className={`chip chip-btn ${board.filtro.includes(p) ? 'on' : ''}`} onClick={() => toggleProjeto(p)}>
                    {p}
                  </button>
                ))}
              </section>
            )}
            {error && (
              <p className="form-error jira-error">
                <CircleAlert size={13} /> {error}
              </p>
            )}
            {board && board.total === 0 && !error && (
              <p className="muted board-empty">Nenhum card atribuído a você{board.filtro.length ? ` em ${board.filtro.join(', ')}` : ''} agora.</p>
            )}
            </div>
            <DndContext sensors={sensors} onDragEnd={onDragEnd}>
              <section
                ref={pan.ref}
                className={`board-scroll jira-board ${pan.ready ? 'pan-ready' : ''} ${pan.panning ? 'panning' : ''}`}
                aria-label="Quadro (espaço + rolar ou arrastar para navegar)"
              >
                {board?.colunas.map((col) => (
                  <JiraColumn key={col.id} nome={col.nome} categoria={col.categoria} n={col.cards.length}>
                    {col.cards.map((card) => (
                      <JiraCardView
                        key={card.key}
                        card={card}
                        opening={opening === card.key}
                        onMove={() => setMoving({ card })}
                        onConversation={() => void openConversation(card)}
                      />
                    ))}
                  </JiraColumn>
                ))}
              </section>
            </DndContext>
            {pan.dica && <span className="board-hint">espaço + rolar para navegar</span>}
          </>
        )}
      </div>
      {moving && (
        <TransitionDialog
          card={moving.card}
          para={moving.para}
          onClose={() => setMoving(undefined)}
          onDone={() => {
            setMoving(undefined)
            load(true)
          }}
        />
      )}
    </main>
  )
}

function JiraColumn({ nome, categoria, n, children }: { nome: string; categoria: string; n: number; children: ReactElement[] }): ReactElement {
  const { setNodeRef, isOver } = useDroppable({ id: `col:${nome}`, data: { status: nome } })
  return (
    <div ref={setNodeRef} className={`board-col jira-col cat-${categoria} ${isOver ? 'over' : ''}`}>
      <h2 className="board-col-head">
        <span className="board-dot" aria-hidden="true" />
        <span className="jira-col-name">{nome}</span>
        <span className="board-n">{n}</span>
      </h2>
      {children}
    </div>
  )
}

function JiraCardView({
  card,
  opening,
  onMove,
  onConversation
}: {
  card: JiraCard
  opening: boolean
  onMove: () => void
  onConversation: () => void
}): ReactElement {
  const { setNodeRef, attributes, listeners, transform, isDragging } = useDraggable({ id: card.key, data: { card } })
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const p = prioridade(card.prioridade)
  return (
    <div
      ref={setNodeRef}
      className={`board-card jira-card ${isDragging ? 'dragging' : ''}`}
      style={transform ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` } : undefined}
      {...attributes}
      {...listeners}
      aria-label={`${card.key}: ${card.titulo}`}
    >
      <div className="jc-top">
        <a className="jc-key mono" href={card.url} target="_blank" rel="noreferrer" title="Abrir no Jira" onPointerDown={(e) => e.stopPropagation()}>
          {card.key}
          <ExternalLink size={11} />
        </a>
        <span className="jc-type">{card.tipo}</span>
        <button
          className="icon-btn jc-more"
          aria-label={`Mais ações para ${card.key}`}
          title="Mover de coluna, abrir no Jira"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => setMenu(e.currentTarget)}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
      <p className="bc-title jc-title">{card.titulo}</p>
      {card.epico && (
        <p className="jc-epic" title={`Épico ${card.epico.key}`}>
          <span className="jc-epic-dot" aria-hidden="true" />
          {card.epico.titulo}
        </p>
      )}
      <div className="jc-foot">
        {p && (
          <span className={`jc-prio ${p.tone}`} title={`Prioridade ${p.label}`}>
            {p.icon}
            {p.label}
          </span>
        )}
        <button
          className="btn btn-small jc-chat"
          disabled={opening}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={onConversation}
          title="Abrir conversa sobre este card (com descrição, critérios de aceite e comentários)"
        >
          <MessageSquarePlus size={13} /> {opening ? 'Abrindo…' : 'Abrir conversa'}
        </button>
      </div>
      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Mover para…', icon: <ArrowRight size={14} />, onSelect: onMove },
            { label: 'Abrir conversa sobre este card', icon: <MessageSquarePlus size={14} />, onSelect: onConversation },
            { label: 'Abrir no Jira', icon: <ExternalLink size={14} />, onSelect: () => window.open(card.url, '_blank') }
          ]}
        />
      )}
    </div>
  )
}

// ---------- mudar de coluna ----------

export function TransitionDialog({
  card,
  para,
  onClose,
  onDone
}: {
  card: JiraCard
  /** Coluna onde o card foi solto (arrastando). */
  para?: string
  onClose: () => void
  onDone: () => void
}): ReactElement {
  const client = useClient()
  const [transitions, setTransitions] = useState<JiraTransition[]>()
  const [chosen, setChosen] = useState<string>()
  const [valores, setValores] = useState<Record<string, string>>({})
  const [extra, setExtra] = useState<JiraField[]>([])
  const [error, setError] = useState<string>()
  const [sending, setSending] = useState(false)

  useEffect(() => {
    client
      .getJiraTransitions(card.key)
      .then((list) => {
        setTransitions(list)
        const direct = para ? list.find((t) => t.para.toLowerCase() === para.toLowerCase()) : undefined
        setChosen(direct?.id ?? (para ? undefined : list[0]?.id))
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [client, card.key, para])

  const t = transitions?.find((x) => x.id === chosen)
  const campos = useMemo(() => [...(t?.campos ?? []), ...extra.filter((e) => !t?.campos.some((c) => c.id === e.id))], [t, extra])
  const noDirect = !!para && !!transitions && !transitions.some((x) => x.para.toLowerCase() === para.toLowerCase())
  const blocked = campos.some((c) => c.tipo === 'no-jira' && c.obrigatorio)

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!t) return
    setSending(true)
    setError(undefined)
    try {
      const r = await client.transitionJira(card.key, t.id, valores)
      if (r.ok) onDone()
      else {
        setError(r.erro)
        setExtra(r.campos.filter((c) => !t.campos.some((x) => x.id === c.id)))
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSending(false)
    }
  }

  return (
    <Modal title={`Mover ${card.key}`} onClose={onClose}>
      <form onSubmit={submit} className="modal-body jira-transition">
        <p className="jt-card">
          <span className="mono">{card.key}</span> {card.titulo}
        </p>
        {!transitions && !error && <p className="muted">Buscando as mudanças possíveis no Jira…</p>}
        {noDirect && (
          <p className="field-help">
            O Jira não deixa ir direto de <strong>{card.status}</strong> para <strong>{para}</strong>. Escolha um dos caminhos
            disponíveis:
          </p>
        )}
        {transitions && transitions.length === 0 && <p className="muted">Este card não tem nenhuma mudança disponível agora.</p>}
        {transitions && transitions.length > 0 && (!para || noDirect) && (
          <div className="jt-options" role="radiogroup" aria-label="Para onde">
            {transitions.map((x) => (
              <label key={x.id} className={`jt-option ${chosen === x.id ? 'on' : ''}`}>
                <input type="radio" name="transicao" checked={chosen === x.id} onChange={() => setChosen(x.id)} />
                <span className={`jt-dot cat-${x.paraCategoria}`} aria-hidden="true" />
                <span className="jt-to">{x.para}</span>
                {x.nome.toLowerCase() !== x.para.toLowerCase() && <span className="jt-name">{x.nome}</span>}
              </label>
            ))}
          </div>
        )}
        {t && campos.length > 0 && (
          <div className="jt-fields">
            <p className="field-help">O Jira pede {campos.length === 1 ? 'este campo' : 'estes campos'} para mudar para {t.para}:</p>
            {campos.map((c) => (
              <FieldInput key={c.id} field={c} value={valores[c.id] ?? ''} onChange={(v) => setValores((o) => ({ ...o, [c.id]: v }))} url={card.url} />
            ))}
          </div>
        )}
        {error && (
          <p className="form-error">
            <CircleAlert size={13} /> {error}
          </p>
        )}
        {t && (
          <p className="jt-confirm">
            Mover <strong>{card.key}</strong> de <strong>{card.status}</strong> para <strong>{t.para}</strong> no Jira?
          </p>
        )}
        <footer className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!t || sending || blocked}>
            {sending ? 'Movendo…' : 'Mover no Jira'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

function FieldInput({ field: c, value, onChange, url }: { field: JiraField; value: string; onChange: (v: string) => void; url: string }): ReactElement {
  const label = (
    <span className="field-label">
      {c.nome}
      {c.obrigatorio && <span className="jt-req"> (obrigatório)</span>}
    </span>
  )
  if (c.tipo === 'no-jira')
    return (
      <div className="field">
        {label}
        <p className="field-help">
          O app ainda não preenche este tipo de campo.{' '}
          <a href={url} target="_blank" rel="noreferrer">
            Preencha no Jira
          </a>{' '}
          e tente de novo.
        </p>
      </div>
    )
  return (
    <label className="field">
      {label}
      {c.tipo === 'texto-longo' ? (
        <textarea className="input textarea" rows={4} value={value} onChange={(e) => onChange(e.target.value)} />
      ) : c.tipo === 'opcao' ? (
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Escolha…</option>
          {c.opcoes?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nome}
            </option>
          ))}
        </select>
      ) : c.tipo === 'opcoes' ? (
        <select
          className="input"
          multiple
          value={value ? value.split(',') : []}
          onChange={(e) => onChange([...e.target.selectedOptions].map((o) => o.value).join(','))}
        >
          {c.opcoes?.map((o) => (
            <option key={o.id} value={o.id}>
              {o.nome}
            </option>
          ))}
        </select>
      ) : (
        <input
          className="input"
          type={c.tipo === 'data' ? 'date' : c.tipo === 'numero' ? 'number' : 'text'}
          value={value}
          placeholder={c.tipo === 'etiquetas' ? 'Ex.: backend, app' : undefined}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </label>
  )
}
