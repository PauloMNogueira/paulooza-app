import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode
} from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import rehypeHighlight from 'rehype-highlight'
import { abrirArquivo } from './MarkdownEditor'
import { caminhoRelativoA, pareceArquivoMarkdown } from '@/markdown-tasks'
import {
  ArrowUp,
  Bot,
  Check,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleX,
  CircleCheckBig,
  CirclePause,
  AlarmClock,
  Copy,
  FileText,
  GitBranch,
  Folder,
  FolderInput,
  FolderPlus,
  ImagePlus,
  Paperclip,
  ShieldCheck,
  ShieldQuestion,
  ShieldX,
  Square,
  Wrench,
  X
} from 'lucide-react'
import { useClient, type Attachment, type Conversation as ConversationT, type EngineEvent, type Message, type PauloozaClient } from '@/api'
import type { Found } from '@/state'
import { STATUS_LABEL, StatusIcon, voltaTexto } from './StatusIcon'
import { TopBar } from './Views'
import { Menu } from './Menu'
import { ModelPicker } from './ModelPicker'
import { AgenteActions, AgenteDialog, ExecucaoHeader, agendaLinha, groupRuns } from './Agentes'
import { CloseConversationDialog, NewProjectDialog } from './Dialogs'

// ---------- mensagens ao vivo ----------

function applyEvent(list: Message[], ev: EngineEvent): Message[] {
  if (ev.type === 'message.added') return list.some((m) => m.id === ev.message.id) ? list : [...list, ev.message]
  if (ev.type === 'message.updated') return list.map((m) => (m.id === ev.message.id ? ev.message : m))
  if (ev.type === 'message.delta')
    return list.map((m) => (m.id === ev.messageId ? { ...m, text: m.text + ev.text } : m))
  return list
}

function useMessages(client: PauloozaClient, conversationId: string, live: boolean): Message[] | undefined {
  const [messages, setMessages] = useState<Message[]>()
  useEffect(() => {
    let alive = true
    let loaded = false
    const early: EngineEvent[] = []
    setMessages(undefined)
    const off = live
      ? client.subscribe((ev) => {
          if (!('conversationId' in ev) || ev.conversationId !== conversationId) return
          if (!ev.type.startsWith('message.')) return
          if (!loaded) early.push(ev)
          else setMessages((list) => applyEvent(list ?? [], ev))
        })
      : () => {}
    client.getMessages(conversationId).then((list) => {
      if (!alive) return
      loaded = true
      setMessages(early.reduce(applyEvent, list))
    })
    return () => {
      alive = false
      off()
    }
  }, [client, conversationId, live])
  return messages
}

// ---------- tela ----------

export function ConversationView({
  found,
  onOpenConversation,
  live,
  terminalOpen,
  onToggleTerminal
}: {
  found: Found
  onOpenConversation: (id: string) => void
  live: boolean
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  const client = useClient()
  const { conversation, worker, project } = found
  const current = worker ?? conversation
  const messages = useMessages(client, current.id, live)
  const isArchived = project.archived.some((c) => c.id === conversation.id)
  const pendingPermission = messages?.some((m) => m.permission?.state === 'pendente') ?? false
  const busy = current.status === 'trabalhando' || (current.status === 'esperando' && pendingPermission)
  const [preview, setPreview] = useState<Attachment>()
  const [closing, setClosing] = useState(false)
  const [reopenError, setReopenError] = useState<string>()
  const [dragging, setDragging] = useState(false)
  const composerRef = useRef<ComposerHandle>(null)
  const agente = !worker && conversation.automatico ? conversation : undefined
  const [editingAgente, setEditingAgente] = useState(false)
  // Execuções abertas/fechadas pelo Paulo (o padrão: só as sem novidade ficam recolhidas).
  const [runToggle, setRunToggle] = useState<Record<string, boolean>>({})

  // O que esperava pelo Paulo foi visto (a permissão continua esperando).
  useEffect(() => {
    if (!live || current.status !== 'esperando') return
    const mark = (): void => {
      if (document.hasFocus()) void client.markSeen(current.id).catch(() => {})
    }
    mark()
    window.addEventListener('focus', mark)
    return () => window.removeEventListener('focus', mark)
  }, [client, current.id, current.status, live, messages?.length])

  // Rolagem: segue o fim enquanto o Paulo estiver lá embaixo.
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  useLayoutEffect(() => {
    atBottom.current = true
  }, [current.id])
  useLayoutEffect(() => {
    const el = scroller.current
    if (el && atBottom.current) el.scrollTop = el.scrollHeight
  }, [messages])

  const onDrop = (e: DragEvent): void => {
    e.preventDefault()
    setDragging(false)
    if (!live || isArchived) return
    composerRef.current?.addFiles(Array.from(e.dataTransfer.files))
  }

  return (
    <main
      className="center"
      data-conversation={current.id}
      onDragOver={(e) => {
        if (!live || isArchived || !e.dataTransfer.types.includes('Files')) return
        e.preventDefault()
        setDragging(true)
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target || !e.currentTarget.contains(e.relatedTarget as Node)) setDragging(false)
      }}
      onDrop={onDrop}
    >
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        {worker ? (
          <nav className="breadcrumb" aria-label="Caminho do worker">
            <button className="crumb-link" onClick={() => onOpenConversation(conversation.id)}>
              {conversation.title}
            </button>
            <span className="crumb-sep">/</span>
            <span className="crumb-current">{worker.title}</span>
            <span className="crumb-bar" aria-hidden="true" />
            <span className="crumb-agent">
              <Bot size={14} />
              {worker.agent}
            </span>
          </nav>
        ) : (
          <div className="title-block">
            <EditableTitle
              title={conversation.title}
              editable={live && !isArchived}
              onRename={(t) => client.renameConversation(conversation.id, t)}
            />
            <span className="conv-sub">
              {agente ? agendaLinha(agente) : conversation.cardId ? `${project.name} · Painel · etapa ${conversation.etapaNome ?? ''}` : project.name}
            </span>
            {(conversation.pasta || conversation.cwd) && !(agente && !agente.automatico?.pasta) && (
              <span
                className="conv-sub conv-folder"
                title={
                  conversation.copias?.length
                    ? `Cópia isolada (a pasta original estava ocupada)\n${conversation.copias.map((c) => `${c.caminho} · branch ${c.branch}`).join('\n')}`
                    : conversation.cwd
                }
              >
                {conversation.copias?.length ? <GitBranch size={12} /> : <Folder size={12} />}
                {conversation.pasta ?? 'pasta temporária'}
                {conversation.copias?.length ? <span className="copy-tag">cópia</span> : null}
              </span>
            )}
          </div>
        )}
        <span className="topbar-status">
          <StatusIcon status={current.status} size={13} />
          {isArchived
            ? 'Arquivada'
            : current.status === 'pausado' && 'voltaAs' in current && current.voltaAs
              ? `Pausado · ${voltaTexto(current.voltaAs)}`
              : STATUS_LABEL[current.status]}
        </span>
        {agente && !isArchived && (
          <AgenteActions conversation={agente} busy={busy} live={live} onEdit={() => setEditingAgente(true)} />
        )}
        {!worker && !agente && !isArchived && live && (
          <button
            className="btn btn-small topbar-done"
            disabled={busy}
            title={
              busy
                ? 'Espere o Claude terminar (ou interrompa) para encerrar'
                : conversation.cardId
                  ? 'Junta o trabalho na branch base do card e arquiva o worker (sem memória)'
                  : 'Memória, apaga a cópia isolada e arquiva'
            }
            onClick={() => setClosing(true)}
          >
            <CircleCheckBig size={14} /> {conversation.cardId ? 'Fechar worker' : 'Pronto, acabamos'}
          </button>
        )}
      </TopBar>

      <div
        className="messages"
        ref={scroller}
        onScroll={(e) => {
          const el = e.currentTarget
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
        }}
      >
        <div className="messages-inner">
          {!worker && conversation.placement && !isArchived && (
            <PlacementLine found={found} live={live} />
          )}
          {messages && messages.length === 0 && (
            <div className="conv-empty">
              <p className="conv-empty-title">{agente ? 'Agente pronto' : 'Conversa nova'}</p>
              <p className="muted">
                {agente
                  ? `Roda ${agente.automatico!.agendaTexto}${agente.automatico!.proximo ? `; a primeira execução é ${agente.automatico!.proximo}` : ''}. Use "Rodar agora" para ver como ele se sai. Você também pode conversar com ele por aqui.`
                  : project.fixed
                  ? 'Roda numa pasta temporária do app.'
                  : project.pastas.length
                    ? `Roda em ${project.pastas.join(', ')}.`
                    : 'A pasta certa é escolhida pela primeira mensagem, só dentro das pastas-raiz do perfil.'}{' '}
                Arraste imagens ou PDFs para anexar.
              </p>
            </div>
          )}
          {messages &&
            (agente
              ? groupRuns(messages).map((g, gi) => {
                  const id = g.head?.id ?? `g${gi}`
                  const open = g.head ? (runToggle[id] ?? g.head.execucao?.estado !== 'sem-novidade') : true
                  return (
                    <div key={id} className={g.head ? 'execucao-group' : undefined}>
                      {g.head && (
                        <ExecucaoHeader m={g.head} open={open} onToggle={() => setRunToggle((t) => ({ ...t, [id]: !open }))} />
                      )}
                      {open &&
                        g.items.map((m, i) => (
                          <MessageRow key={m.id ?? `${id}-${i}`} m={m} conversationId={current.id} live={live} onPreview={setPreview} />
                        ))}
                    </div>
                  )
                })
              : messages.map((m, i) => (
                  <MessageRow key={m.id ?? i} m={m} conversationId={current.id} live={live} onPreview={setPreview} />
                )))}
        </div>
      </div>

      {isArchived && !worker && (
        <div className="archived-bar">
          <span>
            Conversa arquivada
            {conversation.closedAt ? ` em ${new Date(conversation.closedAt).toLocaleDateString('pt-BR')}` : ''}. Só para ler.
          </span>
          <button
            className="btn btn-small"
            disabled={!live}
            onClick={async () => {
              setReopenError(undefined)
              try {
                const r = await client.reopenConversation(conversation.id)
                onOpenConversation(r.conversation.id)
              } catch (e) {
                setReopenError(e instanceof Error ? e.message : String(e))
              }
            }}
          >
            Reabrir como conversa nova
          </button>
          {reopenError && <span className="form-error">{reopenError}</span>}
        </div>
      )}
      {!isArchived && !worker && conversation.lembretes?.length ? (
        <RemindersBar conversation={conversation} live={live} />
      ) : null}
      {!isArchived && !worker && conversation.pausa && (
        <PauseBar conversation={conversation} live={live} />
      )}
      {editingAgente && agente && (
        <AgenteDialog profile={found.profile} conversation={agente} onClose={() => setEditingAgente(false)} />
      )}
      {closing && (
        <CloseConversationDialog
          conversation={conversation}
          projectFixed={!!project.fixed}
          onClose={() => setClosing(false)}
        />
      )}

      <Composer
        ref={composerRef}
        key={current.id}
        conversationId={current.id}
        disabled={!live || isArchived}
        placeholder={
          isArchived
            ? 'Conversa arquivada (somente leitura)'
            : !live
              ? 'Dados de exemplo'
              : worker
                ? `Escreva para ${worker.agent}…`
                : busy
                  ? 'Escreva para somar ao que o Claude está fazendo…'
                  : 'Escreva aqui…'
        }
        busy={busy}
        extra={
          isArchived ? undefined : (
            <ModelPicker profileId={found.profile.id} conversationId={current.id} value={current.modelo} disabled={!live} />
          )
        }
      />

      {dragging && (
        <div className="drop-overlay" aria-hidden="true">
          <div className="drop-card">
            <ImagePlus size={26} strokeWidth={1.6} />
            <span>Solte para anexar</span>
            <span className="muted">Imagens e PDFs</span>
          </div>
        </div>
      )}
      {preview && <Lightbox attachment={preview} onClose={() => setPreview(undefined)} />}
    </main>
  )
}

const PLACEMENT_TEXT: Record<string, string> = {
  existente: 'Coloquei em',
  novo: 'Coloquei em',
  conversas: 'Coloquei em',
  movida: 'Está em'
}

/** Linha discreta do "+" do perfil: onde a conversa ficou, com "mudar". */
function PlacementLine({ found, live }: { found: Found; live: boolean }): ReactElement {
  const client = useClient()
  const { profile, project, conversation } = found
  const [menu, setMenu] = useState(false)
  const [newProject, setNewProject] = useState(false)
  const [error, setError] = useState<string>()
  const btn = useRef<HTMLButtonElement>(null)
  const kind = conversation.placement?.kind ?? 'movida'

  const move = async (projectId: string): Promise<void> => {
    setError(undefined)
    try {
      await client.moveConversation(conversation.id, projectId)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const others = profile.projects.filter((p) => p.id !== project.id)
  return (
    <div className="placement-line">
      <FolderInput size={13} />
      <span>
        {PLACEMENT_TEXT[kind]} <strong>{project.name}</strong>
        {kind === 'novo' && ', projeto novo'}
      </span>
      <span className="placement-sep">·</span>
      <button
        ref={btn}
        className="link-btn"
        disabled={!live}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((o) => !o)}
      >
        mudar
      </button>
      {error && <span className="form-error">{error}</span>}
      {menu && (
        <Menu
          anchor={btn.current}
          align="left"
          onClose={() => setMenu(false)}
          items={[
            ...[...others.filter((p) => !p.fixed), ...others.filter((p) => p.fixed)].map((p) => ({
              label: p.name,
              icon: <Folder size={14} />,
              onSelect: () => void move(p.id)
            })),
            { label: 'Novo projeto…', icon: <FolderPlus size={14} />, onSelect: () => setNewProject(true) }
          ]}
        />
      )}
      {newProject && (
        <NewProjectDialog
          profileName={profile.name}
          onClose={() => setNewProject(false)}
          onCreate={async (name) => {
            const p = await client.createProject(profile.id, name)
            await client.moveConversation(conversation.id, p.id)
            setNewProject(false)
          }}
        />
      )}
    </div>
  )
}

function EditableTitle({
  title,
  editable,
  onRename
}: {
  title: string
  editable: boolean
  onRename: (t: string) => Promise<void>
}): ReactElement {
  const [editing, setEditing] = useState(false)
  const [value, setValue] = useState(title)
  useEffect(() => setValue(title), [title])
  if (!editing)
    return (
      <h1
        className="conv-title"
        title={editable ? 'Dois cliques para renomear' : undefined}
        onDoubleClick={() => editable && setEditing(true)}
      >
        {title}
      </h1>
    )
  const commit = (): void => {
    setEditing(false)
    if (value.trim() && value.trim() !== title) void onRename(value.trim()).catch(() => setValue(title))
    else setValue(title)
  }
  return (
    <input
      className="title-input"
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') {
          setValue(title)
          setEditing(false)
        }
      }}
    />
  )
}

// ---------- linhas ----------

const MessageRow = memo(function MessageRow({
  m,
  conversationId,
  live,
  onPreview
}: {
  m: Message
  conversationId: string
  live: boolean
  onPreview: (a: Attachment) => void
}): ReactElement {
  if (m.role === 'paulo')
    return (
      <div className="msg msg-paulo">
        {m.attachments && m.attachments.length > 0 && (
          <div className="msg-attachments">
            {m.attachments.map((a) => (
              <AttachmentThumb key={a.id} attachment={a} onOpen={() => onPreview(a)} />
            ))}
          </div>
        )}
        {m.text && <div className="bubble">{m.text}</div>}
      </div>
    )
  if (m.role === 'atividade') return <ToolRow m={m} />
  if (m.role === 'permissao') return <PermissionCard m={m} conversationId={conversationId} live={live} />
  if (m.role === 'aviso')
    return (
      <div className={`msg msg-notice ${m.detailMarkdown ? 'notice-done' : ''} ${m.lembrete ? 'notice-reminder' : ''}`}>
        {m.lembrete ? <AlarmClock size={14} /> : m.detailMarkdown ? <CircleCheck size={14} /> : <CircleAlert size={14} />}
        <div>
          <div>{m.text}</div>
          {m.detail &&
            (m.detailMarkdown ? (
              <div className="notice-detail notice-md">
                <Markdown text={m.detail} />
              </div>
            ) : (
              <div className="notice-detail">{m.detail}</div>
            ))}
        </div>
      </div>
    )
  if (m.role === 'worker')
    return (
      <div className="msg msg-worker">
        <CircleCheck size={15} className="status-done" />
        <div>
          <div className="worker-head">{m.text}</div>
          {m.detail && <div className="muted">{m.detail}</div>}
        </div>
      </div>
    )
  return (
    <div className={`msg msg-claude ${m.streaming ? 'streaming' : ''}`}>
      <Markdown text={m.text} />
    </div>
  )
})

function ToolRow({ m }: { m: Message }): ReactElement {
  const [open, setOpen] = useState(false)
  const tool = m.tool
  if (!tool)
    return (
      <div className="msg msg-activity">
        <Wrench size={13} />
        <span>{m.text}</span>
        {m.detail && <span className="muted">· {m.detail}</span>}
      </div>
    )
  const icon = !tool.done ? (
    <StatusIcon status="trabalhando" size={13} />
  ) : tool.isError ? (
    <CircleX size={13} className="tool-error" />
  ) : (
    <Wrench size={13} />
  )
  return (
    <div className={`msg msg-activity tool ${open ? 'open' : ''}`}>
      <button className="tool-line" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        {icon}
        <span className="tool-text">{m.text}</span>
        {tool.isError && <span className="tool-badge">falhou</span>}
        <ChevronRight size={13} className="tool-chevron" />
      </button>
      {open && (
        <div className="tool-detail">
          <div className="tool-label">{tool.name}</div>
          <pre>{tool.input}</pre>
          {tool.output !== undefined && (
            <>
              <div className="tool-label">Saída</div>
              <pre className={tool.isError ? 'is-error' : ''}>{tool.output || '(vazia)'}</pre>
            </>
          )}
        </div>
      )}
    </div>
  )
}

const PERMISSION_DONE: Record<string, { label: string; icon: ReactNode }> = {
  permitido: { label: 'Permitido', icon: <ShieldCheck size={15} /> },
  'permitido-sempre': { label: 'Permitido sempre neste projeto', icon: <ShieldCheck size={15} /> },
  negado: { label: 'Negado', icon: <ShieldX size={15} /> },
  cancelado: { label: 'Cancelado', icon: <ShieldX size={15} /> }
}

function PermissionCard({ m, conversationId, live }: { m: Message; conversationId: string; live: boolean }): ReactElement {
  const client = useClient()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string>()
  const p = m.permission
  const pending = !p || p.state === 'pendente'

  const answer = async (decision: 'permitir' | 'permitir-sempre' | 'negar'): Promise<void> => {
    if (!p) return
    setSending(true)
    setError(undefined)
    try {
      await client.answerPermission(conversationId, p.requestId, decision)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setSending(false)
    }
  }

  if (!pending && p) {
    const done = PERMISSION_DONE[p.state]
    return (
      <div className={`msg msg-permission resolved state-${p.state}`}>
        <div className="perm-head">
          {done.icon}
          <span className="perm-text">{m.text}</span>
          <span className="perm-state">{done.label}</span>
        </div>
        {m.detail && <LongCommand text={m.detail} lines={2} />}
      </div>
    )
  }
  const disabled = !live || !p || sending
  return (
    <div className="msg msg-permission">
      <div className="perm-head">
        <ShieldQuestion size={16} />
        <span>
          O Claude quer: <strong>{m.text}</strong>
        </span>
      </div>
      {m.detail && <LongCommand text={m.detail} lines={3} />}
      <div className="perm-actions">
        <button className="btn btn-primary" disabled={disabled} onClick={() => answer('permitir')}>
          <Check size={14} /> Permitir
        </button>
        <button className="btn" disabled={disabled} onClick={() => answer('permitir-sempre')}>
          Permitir sempre
        </button>
        <button className="btn" disabled={disabled} onClick={() => answer('negar')}>
          <X size={14} /> Negar
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
    </div>
  )
}

/** Comando que nunca passa da largura do cartão: recolhido em poucas linhas, com "ver tudo". */
function LongCommand({ text, lines }: { text: string; lines: number }): ReactElement {
  const ref = useRef<HTMLElement>(null)
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    const check = (): void => setOverflows(el.scrollHeight > el.clientHeight + 1)
    check()
    const ro = new ResizeObserver(check)
    ro.observe(el)
    return () => ro.disconnect()
  }, [text, open])
  return (
    <div className="perm-cmd-wrap">
      <code
        ref={ref}
        className={`perm-cmd ${open ? 'open' : 'clamped'}`}
        style={open ? undefined : ({ WebkitLineClamp: lines, '--lines': lines } as React.CSSProperties)}
      >
        {text}
      </code>
      {(overflows || open) && (
        <button type="button" className="perm-more" onClick={() => setOpen((o) => !o)}>
          {open ? 'recolher' : 'ver tudo'}
        </button>
      )}
    </div>
  )
}

// ---------- markdown ----------

const Markdown = memo(function Markdown({ text }: { text: string }): ReactElement {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { detect: false }]]}
        components={{
          pre: CodeBlock,
          // `docs/spec.md` no texto abre no editor da direita (SPEC 17b, item 2b).
          code: ({ className, children }) => {
            const t = typeof children === 'string' ? children : undefined
            if (!className && t && pareceArquivoMarkdown(t))
              return (
                <code className="md-link-arquivo" role="link" tabIndex={0} title="Abrir no editor (painel da direita)" onClick={() => abrirArquivo(t.trim())}>
                  {children}
                </code>
              )
            return <code className={className}>{children}</code>
          },
          a: ({ href, children }) => {
            const local = href ? caminhoRelativoA('/', href) : undefined
            return local && !/^https?:/.test(href ?? '') ? (
              <a
                href={href}
                onClick={(e) => {
                  e.preventDefault()
                  abrirArquivo(href!.startsWith('/') || href!.startsWith('~') ? local : href!.split('#')[0])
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
        {text}
      </ReactMarkdown>
    </div>
  )
})

function CodeBlock({ children }: { children?: ReactNode }): ReactElement {
  const ref = useRef<HTMLPreElement>(null)
  const [copied, setCopied] = useState(false)
  const child = Array.isArray(children) ? children[0] : children
  const className =
    child && typeof child === 'object' && 'props' in child
      ? String((child.props as { className?: string }).className ?? '')
      : ''
  const lang = /language-([\w+#-]+)/.exec(className)?.[1]
  return (
    <div className="code-block">
      <div className="code-head">
        <span className="code-lang">{lang ?? 'texto'}</span>
        <button
          className="code-copy"
          onClick={() => {
            void navigator.clipboard.writeText(ref.current?.innerText ?? '')
            setCopied(true)
            setTimeout(() => setCopied(false), 1400)
          }}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? 'Copiado' : 'Copiar'}
        </button>
      </div>
      <pre ref={ref}>{children}</pre>
    </div>
  )
}

// ---------- anexos ----------

function AttachmentThumb({
  attachment: a,
  localUrl,
  onOpen,
  onRemove,
  state
}: {
  attachment?: Attachment
  localUrl?: string
  onOpen?: () => void
  onRemove?: () => void
  state?: 'enviando' | 'erro'
  name?: string
}): ReactElement {
  const client = useClient()
  const isImage = a ? a.kind === 'imagem' : !!localUrl
  const src = localUrl ?? (a && isImage ? client.attachmentUrl(a) : undefined)
  return (
    <div className={`thumb ${isImage ? 'thumb-image' : 'thumb-file'} ${state ? `thumb-${state}` : ''}`}>
      <button className="thumb-open" onClick={onOpen} disabled={!onOpen} title={a?.name}>
        {isImage && src ? (
          <img src={src} alt={a?.name ?? 'anexo'} draggable={false} />
        ) : (
          <>
            <FileText size={18} />
            <span className="thumb-name">{a?.name ?? 'PDF'}</span>
          </>
        )}
      </button>
      {state === 'enviando' && <span className="thumb-spinner"><StatusIcon status="trabalhando" size={16} /></span>}
      {onRemove && (
        <button className="thumb-remove" onClick={onRemove} aria-label="Remover anexo">
          <X size={11} strokeWidth={3} />
        </button>
      )}
    </div>
  )
}

function Lightbox({ attachment, onClose }: { attachment: Attachment; onClose: () => void }): ReactElement {
  const client = useClient()
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  const url = client.attachmentUrl(attachment)
  return (
    <div className="lightbox" onClick={onClose}>
      {attachment.kind === 'imagem' ? (
        <img src={url} alt={attachment.name} onClick={(e) => e.stopPropagation()} />
      ) : (
        <iframe title={attachment.name} src={url} onClick={(e) => e.stopPropagation()} />
      )}
      <span className="lightbox-name">{attachment.name}</span>
    </div>
  )
}

const ACCEPT = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']
const MAX_IMAGE_BYTES = 3.5 * 1024 * 1024
const MAX_IMAGE_SIDE = 2000

/** Imagens grandes são reduzidas antes de subir (o limite da API é ~5 MB por imagem). */
async function shrinkImage(file: File): Promise<File> {
  if (!file.type.startsWith('image/') || file.type === 'image/gif') return file
  const bmp = await createImageBitmap(file)
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bmp.width, bmp.height))
  if (scale === 1 && file.size <= MAX_IMAGE_BYTES) return file
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(bmp.width * scale)
  canvas.height = Math.round(bmp.height * scale)
  canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/jpeg', 0.86))
  if (!blob) return file
  return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' })
}

// ---------- caixa de texto ----------

interface Pending {
  key: string
  name: string
  localUrl?: string
  state: 'enviando' | 'pronto' | 'erro'
  attachment?: Attachment
}

export interface ComposerHandle {
  addFiles: (files: File[]) => void
}

export const Composer = function Composer({
  ref,
  conversationId,
  disabled,
  placeholder,
  busy,
  onSend,
  extra
}: {
  ref?: React.Ref<ComposerHandle>
  conversationId: string
  disabled: boolean
  placeholder: string
  busy: boolean
  /** Algo ao lado do botão de enviar (ex.: o seletor de modelo). */
  extra?: ReactNode
  /** Outro destino para a mensagem (ex.: o "+" do perfil). Padrão: enviar nesta conversa. */
  onSend?: (text: string, attachmentIds: string[]) => Promise<void>
}): ReactElement {
  const client = useClient()
  const [text, setText] = useState('')
  const [pending, setPending] = useState<Pending[]>([])
  const [error, setError] = useState<string>()
  const [sending, setSending] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  const textarea = useRef<HTMLTextAreaElement>(null)

  const addFiles = useCallback(
    (files: File[]) => {
      setError(undefined)
      for (const original of files) {
        if (!ACCEPT.includes(original.type)) {
          setError(`"${original.name}" não pode ser anexado: só imagens (PNG, JPEG, GIF, WebP) e PDFs.`)
          continue
        }
        const key = Math.random().toString(36).slice(2)
        const localUrl = original.type.startsWith('image/') ? URL.createObjectURL(original) : undefined
        setPending((p) => [...p, { key, name: original.name, localUrl, state: 'enviando' }])
        void (async () => {
          try {
            const attachment = await client.uploadAttachment(await shrinkImage(original))
            setPending((p) => p.map((x) => (x.key === key ? { ...x, state: 'pronto', attachment } : x)))
          } catch (e) {
            setPending((p) => p.map((x) => (x.key === key ? { ...x, state: 'erro' } : x)))
            setError(e instanceof Error ? e.message : String(e))
          }
        })()
      }
    },
    [client]
  )

  useEffect(() => {
    if (!ref) return
    const handle = { addFiles }
    if (typeof ref === 'function') ref(handle)
    else (ref as React.RefObject<ComposerHandle | null>).current = handle
  }, [ref, addFiles])

  // Altura acompanha o texto até um limite.
  useLayoutEffect(() => {
    const el = textarea.current
    if (!el) return
    el.style.height = '0px'
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`
  }, [text])

  useEffect(() => {
    if (!disabled) textarea.current?.focus()
  }, [disabled, conversationId])

  const uploading = pending.some((p) => p.state === 'enviando')
  const ready = pending.filter((p) => p.state === 'pronto' && p.attachment)
  const canSend = !disabled && !sending && !uploading && (text.trim().length > 0 || ready.length > 0)

  const send = async (): Promise<void> => {
    if (!canSend) return
    setSending(true)
    setError(undefined)
    try {
      const ids = ready.map((p) => p.attachment!.id)
      if (onSend) await onSend(text, ids)
      else await client.sendMessage(conversationId, text, ids)
      pending.forEach((p) => p.localUrl && URL.revokeObjectURL(p.localUrl))
      setText('')
      setPending([])
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSending(false)
      textarea.current?.focus()
    }
  }

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      void send()
    }
  }

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>): void => {
    const files = Array.from(e.clipboardData.files)
    if (files.length) {
      e.preventDefault()
      addFiles(files)
    }
  }

  return (
    <div className="composer-wrap">
      <div className={`composer ${disabled ? 'is-disabled' : ''}`} aria-disabled={disabled}>
        {pending.length > 0 && (
          <div className="composer-attachments">
            {pending.map((p) => (
              <AttachmentThumb
                key={p.key}
                attachment={p.attachment}
                localUrl={p.localUrl}
                state={p.state === 'pronto' ? undefined : p.state}
                onRemove={() => {
                  if (p.localUrl) URL.revokeObjectURL(p.localUrl)
                  setPending((list) => list.filter((x) => x.key !== p.key))
                }}
              />
            ))}
          </div>
        )}
        <div className="composer-row">
          <button
            className="icon-btn composer-attach"
            title="Anexar imagem ou PDF"
            aria-label="Anexar"
            disabled={disabled}
            onClick={() => fileInput.current?.click()}
          >
            <Paperclip size={16} />
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept={ACCEPT.join(',')}
            hidden
            onChange={(e) => {
              addFiles(Array.from(e.target.files ?? []))
              e.target.value = ''
            }}
          />
          <textarea
            ref={textarea}
            className="composer-input"
            rows={1}
            value={text}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKeyDown}
            onPaste={onPaste}
          />
          {extra}
          {busy && !canSend ? (
            <button
              className="send stop"
              title="Interromper"
              aria-label="Interromper"
              onClick={() => void client.interrupt(conversationId)}
            >
              <Square size={11} fill="currentColor" strokeWidth={0} />
            </button>
          ) : (
            <button className="send" disabled={!canSend} aria-label="Enviar" onClick={() => void send()}>
              <ArrowUp size={16} strokeWidth={2.5} />
            </button>
          )}
        </div>
      </div>
      {error && <p className="composer-error">{error}</p>}
    </div>
  )
}

/** Pausada pelo limite de uso do projeto (SPEC seção 8): por quê, quando volta e "continuar mesmo assim". */
function PauseBar({ conversation, live }: { conversation: ConversationT; live: boolean }): ReactElement {
  const client = useClient()
  const [error, setError] = useState<string>()
  const [sending, setSending] = useState(false)
  const pausa = conversation.pausa!
  return (
    <div className="pause-bar" role="status">
      <CirclePause size={16} className="pause-bar-icon" aria-hidden="true" />
      <span className="pause-bar-text">
        <strong>Pausada pelo limite do projeto.</strong> {pausa.motivo.charAt(0).toUpperCase() + pausa.motivo.slice(1)}.{' '}
        {conversation.voltaAs ? `Ela ${voltaTexto(conversation.voltaAs)} sozinha.` : 'Ela volta sozinha quando a janela renovar.'}
        {conversation.guardadas
          ? ` ${conversation.guardadas === 1 ? '1 mensagem guardada' : `${conversation.guardadas} mensagens guardadas`} para quando voltar.`
          : ''}
      </span>
      <button
        className="btn btn-small"
        disabled={!live || sending}
        title="Ignora o limite deste projeto até a janela renovar"
        onClick={async () => {
          setError(undefined)
          setSending(true)
          try {
            await client.continueAnyway(conversation.id)
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
          } finally {
            setSending(false)
          }
        }}
      >
        Continuar mesmo assim
      </button>
      {error && <span className="form-error">{error}</span>}
    </div>
  )
}

/** Lembretes ativos desta conversa (SPEC seção 10): o que e quando, com cancelar. */
function RemindersBar({ conversation, live }: { conversation: ConversationT; live: boolean }): ReactElement {
  const client = useClient()
  const [error, setError] = useState<string>()
  const list = conversation.lembretes ?? []
  return (
    <div className="reminders-bar" aria-label="Lembretes desta conversa">
      {list.map((r) => (
        <div key={r.id} className="reminder-item">
          <AlarmClock size={14} className="reminder-icon" aria-hidden="true" />
          <span className="reminder-text" title={r.pedido}>
            <span className="reminder-when">{r.quando}</span> · {r.pedido}
          </span>
          <button
            className="icon-btn"
            disabled={!live}
            aria-label="Cancelar lembrete"
            title="Cancelar lembrete"
            onClick={async () => {
              setError(undefined)
              try {
                await client.cancelReminder(r.id)
              } catch (e) {
                setError(e instanceof Error ? e.message : String(e))
              }
            }}
          >
            <X size={13} />
          </button>
        </div>
      ))}
      {error && <span className="form-error">{error}</span>}
    </div>
  )
}
