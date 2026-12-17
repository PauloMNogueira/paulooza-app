import { useBoardPan } from '@/board-pan'
import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import {
  ChevronDown,
  LayoutDashboard,
  Plus,
  Check,
  ChevronRight,
  Circle,
  CircleCheck,
  CircleX,
  PanelRight,
} from 'lucide-react'
import { useClient, type Painel, type Profile, type Project } from '@/api'
import {
  Blob,
  DISPLAY_FONTS,
  VARIANTS,
  Wordmark,
  displayFontStyle,
  type DisplayFontId,
  type Variant,
  type VariantId
} from '@/identity'
import { PainelBoard } from './PainelBoard'
import { StatusIcon } from './StatusIcon'

// ---------- topo do centro ----------

export function TopBar({
  children,
  terminalOpen,
  onToggleTerminal
}: {
  children: ReactNode
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  return (
    <header className="topbar">
      <div className="topbar-main">{children}</div>
      <button
        className={`icon-btn topbar-btn ${terminalOpen ? 'on' : ''}`}
        onClick={onToggleTerminal}
        title="Terminal (⌘J)"
        aria-pressed={terminalOpen}
      >
        <PanelRight size={16} />
      </button>
    </header>
  )
}

// ---------- Painel ----------

export function PainelView({
  project,
  onOpenWorker,
  onOpenConversation,
  terminalOpen,
  onToggleTerminal
}: {
  project: Project
  onOpenWorker: (id: string, parentId: string) => void
  /** Worker de um card (é uma conversa do Painel). */
  onOpenConversation: (id: string) => void
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  const client = useClient()
  const [painel, setPainel] = useState<Painel>()
  const pan = useBoardPan()
  // Ao vivo: o Claude (ou o Paulo em outra janela) move as tarefas e os workers mudam de status.
  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = (): void => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        client
          .getPainel(project.id)
          .then((p) => alive && setPainel(p))
          .catch(() => {})
      }, 150)
    }
    load()
    const off = client.subscribe((ev) => {
      if (
        (ev.type === 'painel.updated' && ev.projectId === project.id) ||
        ev.type === 'conversation.status' ||
        ev.type === 'profiles.changed'
      )
        load()
    })
    return () => {
      alive = false
      clearTimeout(timer)
      off()
    }
  }, [client, project.id])

  const total = painel?.colunas.reduce((n, c) => n + c.cards.length, 0) ?? 0

  return (
    <main className="center">
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <div className="title-block">
          <span className="conv-title">{project.name}</span>
          <span className="conv-sub">Painel</span>
        </div>
        <span className="topbar-status">atualizado às {painel?.atualizadoAs ?? '--:--'}</span>
      </TopBar>
      <div className="painel">
        <div className="painel-inner painel-board">
          <section className="painel-section">
            <div className="chips">
              {painel?.resumo.map((c) => (
                <span key={c.label} className={`chip tone-${c.tone}`}>
                  <span className="chip-n">{c.n}</span> {c.label}
                </span>
              ))}
            </div>
          </section>

          <section className="painel-section" aria-label="Quadro">
            {painel && total === 0 && (
              <p className="muted board-empty">
                Crie um card pelo + de A fazer. Arrastar para Fazendo abre o worker da etapa do card; ele deixa um resumo e move
                para Validação. Arrastar para Pronto aprova e passa o card para a próxima etapa.
              </p>
            )}
            <div className="board-wrap">
            {painel && <PainelBoard painel={painel} onChange={setPainel} onOpenWorker={onOpenWorker} onOpenConversation={onOpenConversation} pan={pan} />}
            {pan.dica && <span className="board-hint">espaço + rolar para navegar</span>}
            </div>
          </section>

          <section className="painel-section">
            <h2>Testes</h2>
            {painel && painel.testes.length === 0 && <p className="muted">Nenhum teste registrado.</p>}
            <div className={`tests ${painel?.testes.length ? '' : 'empty'}`}>
              {painel?.testes.map((t) => (
                <div key={t.caso} className="test-row">
                  <span className="test-case">{t.caso}</span>
                  <span className={`test-pill t-${t.status}`}>
                    {t.status === 'passou' ? (
                      <CircleCheck size={13} />
                    ) : t.status === 'falhou' ? (
                      <CircleX size={13} />
                    ) : (
                      <Circle size={13} />
                    )}
                    {t.status === 'passou' ? 'Passou' : t.status === 'falhou' ? 'Falhou' : 'Pendente'}
                  </span>
                  <span className="test-obs">{t.obs}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="painel-section">
            <h2>Notas</h2>
            {painel && !painel.notas && <p className="muted">Sem notas.</p>}
            <div className={`notes ${painel?.notas ? '' : 'empty'}`}>
              {painel?.notas.split('\n').map((l, i) => (
                <p key={i}>{l}</p>
              ))}
            </div>
          </section>
        </div>
      </div>
    </main>
  )
}

// ---------- boas-vindas ----------

export function WelcomeView({
  profile,
  variant,
  terminalOpen,
  onToggleTerminal
}: {
  profile: Profile
  variant: Variant
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  return (
    <main className="center">
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <span />
      </TopBar>
      <div className="welcome">
        <div className="welcome-art" aria-hidden="true">
          <Blob kind={variant.blob} seed={11} color={variant.palette[0]} className="wa wa-1" />
          <Blob kind={variant.blob} seed={4} color={variant.palette[1]} className="wa wa-2" />
          <Blob kind={variant.blob} seed={21} color={variant.palette[2]} className="wa wa-3" />
          <Blob kind={variant.blob} seed={9} color={variant.palette[3]} className="wa wa-4" />
          <Blob kind={variant.blob} seed={15} color={variant.palette[4]} className="wa wa-5" />
        </div>
        <Wordmark variant={variant} size={64} />
        <p className="welcome-sub">
          {profile.name} · {profile.roots.join(' · ')}
        </p>
        <p className="welcome-hint">Escolha uma conversa na lateral ou comece uma nova com o +.</p>
      </div>
    </main>
  )
}

// ---------- tela de teste das identidades ----------

export function VariantsView({
  current,
  onChoose,
  terminalOpen,
  onToggleTerminal
}: {
  current: VariantId
  onChoose: (id: VariantId) => void
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  return (
    <main className="center">
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <div className="title-block">
          <h1 className="conv-title">Identidade visual</h1>
          <span className="conv-sub">Tela de teste da etapa 1 · escolha uma</span>
        </div>
      </TopBar>
      <div className="variants">
        {VARIANTS.map((v) => (
          <section key={v.id} className={`variant ${v.id === current ? 'current' : ''}`}>
            <div className="variant-hero">
              <Wordmark variant={v} size={38} font="variant" />
            </div>
            <div className="variant-blobs" aria-hidden="true">
              {v.palette.map((c, i) => (
                <Blob key={c} kind={v.blob} seed={i * 5 + 2} color={c} className="vb" />
              ))}
            </div>
            <div className="variant-profiles">
              <span className="vp">
                <span className="vp-dot" style={{ background: v.pessoal }} /> Pessoal
              </span>
              <span className="vp">
                <span className="vp-dot" style={{ background: v.trabalho }} /> Trabalho
              </span>
            </div>
            <h2 className="variant-name" style={{ fontFamily: v.font }}>
              {v.label}
            </h2>
            <p className="variant-desc">{v.descricao}</p>
            <button className={`btn ${v.id === current ? '' : 'btn-primary'}`} onClick={() => onChoose(v.id)}>
              {v.id === current ? (
                <>
                  <Check size={14} /> Em uso
                </>
              ) : (
                <>
                  Usar esta <ChevronRight size={14} />
                </>
              )}
            </button>
          </section>
        ))}
      </div>
    </main>
  )
}

// ---------- tela de teste das fontes de display ----------

export function FontsView({
  variant,
  current,
  onChoose,
  terminalOpen,
  onToggleTerminal
}: {
  variant: Variant
  current?: DisplayFontId
  onChoose: (id: DisplayFontId) => void
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  return (
    <main className="center">
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <div className="title-block">
          <h1 className="conv-title">Fonte de display</h1>
          <span className="conv-sub">Tela de teste · {variant.label} · logo e títulos grandes</span>
        </div>
      </TopBar>
      <div className="fonts">
        {DISPLAY_FONTS.map((f, i) => (
          <section key={f.id} className={`font-row ${f.id === current ? 'current' : ''}`} style={displayFontStyle(f)}>
            <div className="font-info">
              <span className="font-index">{i + 1}</span>
              <div>
                <div className="font-name">{f.label}</div>
                <div className="font-style">{f.estilo}</div>
              </div>
            </div>
            <div className="font-sample">
              <Wordmark variant={variant} size={30} />
              <div className="font-title">Atualizar login Salesforce</div>
              <p className="font-desc">{f.descricao}</p>
            </div>
            <div className="font-side" aria-hidden="true">
              <div className="fs-head">
                <Wordmark variant={variant} size={17} />
                <div className="fs-profile">
                  Trabalho <Plus size={13} />
                </div>
              </div>
              <div className="fs-cat">
                <ChevronDown size={11} strokeWidth={2.5} /> Retry do PIX
              </div>
              <div className="fs-row selected">
                <StatusIcon status="esperando" size={13} /> <span className="fs-text">ABC-1234 retry PIX</span>
                <span className="badge">1</span>
              </div>
              <div className="fs-row">
                <StatusIcon status="trabalhando" size={13} /> <span className="fs-text">logs da Lambda</span>
              </div>
              <div className="fs-row">
                <LayoutDashboard size={13} className="row-icon" /> <span className="fs-text">Painel</span>
              </div>
            </div>
            <button className={`btn ${f.id === current ? '' : 'btn-primary'} font-choose`} onClick={() => onChoose(f.id)}>
              {f.id === current ? (
                <>
                  <Check size={14} /> Em uso
                </>
              ) : (
                'Usar esta'
              )}
            </button>
          </section>
        ))}
      </div>
    </main>
  )
}

// ---------- terminal (placeholder) ----------
