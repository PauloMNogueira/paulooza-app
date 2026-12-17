import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { Plus, Settings2 } from 'lucide-react'
import { useClient, type Profile, type SidebarOrder } from '@/api'
import {
  Blob,
  displayFontById,
  variantById,
  variantStyle,
  Wordmark,
  type DisplayFontId,
  type VariantId
} from '@/identity'
import { findConversation, orderedProjects, isWorking, waitingCount, type Selection } from '@/state'
import { Sidebar } from '@/components/Sidebar'
import { FontsView, PainelView, VariantsView, WelcomeView } from '@/components/Views'
import { ABA_TERMINAL, RightPanel } from '@/components/RightPanel'
import type { ArquivoAberto } from '@/components/MarkdownEditor'
import { AgenteDialog } from '@/components/Agentes'
import { ConversationView } from '@/components/Conversation'
import { NewProjectDialog, ProjectSettingsDialog } from '@/components/Dialogs'
import { NewConversationView } from '@/components/NewConversationView'
import { ProfileView } from '@/components/ProfileView'
import { JiraView, useJiraStatus } from '@/components/JiraView'
import { ClaudeView } from '@/components/ClaudeView'

type ProfileId = Profile['id']

// v4: dados reais do motor (os ids da etapa 1 eram de exemplo).
const UI_KEY = 'paulooza.ui.v4'

interface UiState {
  variant: VariantId
  /** Fonte de display escolhida; sem ela, usa a fonte da própria variação. */
  font?: DisplayFontId
  profile: ProfileId
  selection: Partial<Record<ProfileId, Selection>>
  toggles: string[]
}

// Seleção inicial dos dados de exemplo (modo de screenshots da etapa 1).
const MOCK_SELECTION: UiState['selection'] = {
  trabalho: { kind: 'conversa', id: 'tela-login' },
  pessoal: { kind: 'conversa', id: 'etapa1' }
}

const DEFAULT_UI: UiState = {
  variant: 'lava',
  font: 'bricolage',
  profile: 'trabalho',
  selection: {},
  toggles: []
}

function loadUi(mock: boolean): UiState {
  if (mock) return { ...DEFAULT_UI, selection: MOCK_SELECTION }
  try {
    const raw = localStorage.getItem(UI_KEY)
    if (raw) return { ...DEFAULT_UI, ...(JSON.parse(raw) as Partial<UiState>) }
  } catch {
    /* sem armazenamento */
  }
  return DEFAULT_UI
}

type Dialog = { kind: 'novo-projeto' } | { kind: 'projeto'; projectId: string } | { kind: 'agente' } | null

export function App({ mock = false }: { mock?: boolean }): ReactElement {
  const client = useClient()
  const [profiles, setProfiles] = useState<Profile[]>([])
  const [order, setOrder] = useState<SidebarOrder>({ projects: {}, conversations: {} })
  const [ui, setUi] = useState<UiState>(() => loadUi(mock))
  const [terminalOpen, setTerminalOpen] = useState(false)
  // Painel da direita: arquivos markdown abertos e a aba visível (SPEC 17b, item 2b).
  const [arquivos, setArquivos] = useState<ArquivoAberto[]>([])
  const [aba, setAba] = useState<string>(ABA_TERMINAL)
  const conversaAberta = useRef<string | undefined>(undefined)
  const [connected, setConnected] = useState(true)
  const [dialog, setDialog] = useState<Dialog>(null)
  const [jira] = useJiraStatus()
  const reload = useCallback(
    () => Promise.all([client.listProfiles().then(setProfiles), client.getSidebarOrder().then(setOrder)]),
    [client]
  )

  useEffect(() => {
    reload()
  }, [reload])

  // Eventos ao vivo do motor: lateral e status.
  useEffect(
    () =>
      client.subscribe((ev) => {
        if (ev.type === 'profiles.changed') reload()
        else if (ev.type === 'connection') {
          setConnected(ev.state === 'conectado')
          if (ev.state === 'conectado') reload()
        } else if (ev.type === 'conversation.status')
          setProfiles((list) =>
            list.map((p) => ({
              ...p,
              projects: p.projects.map((pr) => ({
                ...pr,
                conversations: pr.conversations.map((c) =>
                  c.id === ev.conversationId
                    ? { ...c, status: ev.status, pendentes: ev.pendentes }
                    : c.workers?.some((w) => w.id === ev.conversationId)
                      ? { ...c, workers: c.workers.map((w) => (w.id === ev.conversationId ? { ...w, status: ev.status } : w)) }
                      : c
                ),
                painelWorkers: pr.painelWorkers?.map((c) => (c.id === ev.conversationId ? { ...c, status: ev.status, pendentes: ev.pendentes } : c))
              }))
            }))
          )
      }),
    [client, reload]
  )

  useEffect(() => {
    if (mock) return
    try {
      localStorage.setItem(UI_KEY, JSON.stringify(ui))
    } catch {
      /* ignora */
    }
  }, [ui, mock])

  const variant = variantById(ui.variant)
  const font = displayFontById(ui.font)
  const toggles = useMemo(() => new Set(ui.toggles), [ui.toggles])
  const profile = profiles.find((p) => p.id === ui.profile) ?? profiles[0]
  const selection = profile ? ui.selection[profile.id] : undefined
  const openConversationId = selection?.kind === 'conversa' ? selection.id : null

  // O app avisa ao macOS qual conversa está aberta (para não notificar o que o Paulo já vê).
  useEffect(() => {
    window.paulooza?.currentConversation?.(openConversationId)
  }, [openConversationId])

  const setVariant = useCallback((id: string) => {
    setUi((u) => ({ ...u, variant: variantById(id).id }))
    window.paulooza?.variantChanged(variantById(id).id)
  }, [])

  const select = useCallback(
    (s: Selection) => setUi((u) => ({ ...u, selection: { ...u.selection, [u.profile]: s } })),
    []
  )

  useEffect(() => {
    window.paulooza?.variantChanged(ui.variant)
    const offs = [
      window.paulooza?.onToggleTerminal(() => setTerminalOpen((o) => !o)),
      window.paulooza?.onSetVariant(setVariant),
      window.paulooza?.onOpenVariants(() => select({ kind: 'identidades' })),
      window.paulooza?.onOpenFonts(() => select({ kind: 'fontes' })),
      // Clique numa notificação do macOS: abre a conversa no perfil dela.
      window.paulooza?.onOpenConversation?.(({ profileId, conversationId }) =>
        setUi((u) => ({
          ...u,
          profile: profileId as typeof u.profile,
          selection: { ...u.selection, [profileId]: { kind: 'conversa', id: conversationId } }
        }))
      )
    ]
    return () => offs.forEach((off) => off?.())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Atalho também no navegador (fora do Electron, ou se o menu não capturar).
  useEffect(() => {
    if (window.paulooza) return
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'j') {
        e.preventDefault()
        setTerminalOpen((o) => !o)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  // "Abrir arquivo" (link no chat, card do Painel, "+" do painel): abre no editor da direita.
  useEffect(() => {
    const onAbrir = (e: Event): void => {
      const d = (e as CustomEvent<{ caminho?: string; conversationId?: string }>).detail
      const conversationId = d?.conversationId ?? conversaAberta.current
      if (!d?.caminho || !conversationId) return
      const key = `${conversationId}:${d.caminho}`
      setArquivos((list) => (list.some((a) => a.key === key) ? list : [...list, { key, conversationId, caminho: d.caminho! }]))
      setAba(key)
      setTerminalOpen(true)
    }
    window.addEventListener('paulooza:abrir-arquivo', onAbrir)
    return () => window.removeEventListener('paulooza:abrir-arquivo', onAbrir)
  }, [])

  // Gancho usado só pelo modo de screenshots (PAULOOZA_SHOTS).
  useEffect(() => {
    window.__paulooza = {
      select: ({ profile: pid, conversationId, selection: sel }) =>
        setUi((u) => {
          const p = pid ?? u.profile
          const next: Selection | undefined = sel ?? (conversationId ? { kind: 'conversa', id: conversationId } : undefined)
          return { ...u, profile: p, selection: next ? { ...u.selection, [p]: next } : u.selection }
        }),
      setState: ({ variant: v, font: f, view, terminal }) => {
        setTerminalOpen(!!terminal)
        setUi((u) => {
          const next: UiState = {
            ...u,
            variant: v ? variantById(v).id : u.variant,
            font: f === undefined ? u.font : (displayFontById(f ?? undefined)?.id ?? undefined),
            toggles: []
          }
          const sel = { ...MOCK_SELECTION }
          next.profile = view === 'pessoal' ? 'pessoal' : 'trabalho'
          if (view === 'painel') sel.trabalho = { kind: 'painel', projectId: 'salesforce' }
          if (view === 'worker') sel.trabalho = { kind: 'worker', id: 'tela-login-app', parentId: 'tela-login' }
          if (view === 'inicio') sel.trabalho = { kind: 'inicio' }
          if (view === 'identidades') sel.trabalho = { kind: 'identidades' }
          if (view === 'fontes') sel.trabalho = { kind: 'fontes' }
          if (view === 'conversa') sel.trabalho = { kind: 'conversa', id: 'ne-1234' }
          if (view === 'comando-longo') sel.trabalho = { kind: 'conversa', id: 'sf-review' }
          next.selection = sel
          return next
        })
      }
    }
  }, [])

  const toggle = useCallback(
    (key: string) =>
      setUi((u) => ({
        ...u,
        toggles: u.toggles.includes(key) ? u.toggles.filter((k) => k !== key) : [...u.toggles, key]
      })),
    []
  )

  const updateOrder = (next: SidebarOrder): void => {
    setOrder(next)
    client.saveSidebarOrder(next)
  }

  const moveConversation = async (conversationId: string, projectId: string, index?: number): Promise<void> => {
    try {
      await client.moveConversation(conversationId, projectId, index)
      setUi((u) => ({ ...u, toggles: u.toggles.filter((k) => k !== `p:${projectId}`) }))
      await reload()
    } catch (e) {
      console.error(e)
    }
  }

  const newConversation = async (projectId: string): Promise<void> => {
    // "+" em Agentes: formulário do agente, não uma conversa vazia.
    if (profile?.projects.find((p) => p.id === projectId)?.agentes) {
      setDialog({ kind: 'agente' })
      return
    }
    try {
      const conv = await client.createConversation(projectId)
      await reload()
      setUi((u) => ({
        ...u,
        toggles: u.toggles.filter((k) => k !== `p:${projectId}`),
        selection: { ...u.selection, [u.profile]: { kind: 'conversa', id: conv.id } }
      }))
    } catch (e) {
      console.error(e)
    }
  }

  if (!profile) return <div className="app loading" style={variantStyle(variant)} />
  const settingsProject =
    dialog?.kind === 'projeto' ? profile.projects.find((p) => p.id === dialog.projectId) : undefined

  const projects = orderedProjects(profile, order)
  const found =
    selection && (selection.kind === 'conversa' || selection.kind === 'worker')
      ? findConversation(profiles, selection.id)
      : undefined
  const painelProject =
    selection?.kind === 'painel' ? projects.find((p) => p.id === selection.projectId) : undefined
  const termToggle = (): void => setTerminalOpen((o) => !o)

  let center: ReactElement
  if (found) {
    center = (
      <ConversationView
        found={found}
        onOpenConversation={(id) => select({ kind: 'conversa', id })}
        live={!mock}
        terminalOpen={terminalOpen}
        onToggleTerminal={termToggle}
      />
    )
  } else if (painelProject) {
    center = (
      <PainelView
        project={painelProject}
        onOpenWorker={(id, parentId) => select({ kind: 'worker', id, parentId })}
        onOpenConversation={(id) => select({ kind: 'conversa', id })}
        terminalOpen={terminalOpen}
        onToggleTerminal={termToggle}
      />
    )
  } else if (selection?.kind === 'jira' && profile.id === 'trabalho') {
    center = (
      <JiraView
        variant={variant}
        status={jira}
        onOpenConversation={async (id) => {
          await reload()
          select({ kind: 'conversa', id })
        }}
        terminalOpen={terminalOpen}
        onToggleTerminal={termToggle}
      />
    )
  } else if (selection?.kind === 'claude') {
    center = (
      <ClaudeView
        key={profile.id}
        profile={profile}
        variant={variant}
        onOpenConversation={async (id) => {
          await reload()
          select({ kind: 'conversa', id })
        }}
        terminalOpen={terminalOpen}
        onToggleTerminal={termToggle}
      />
    )
  } else if (selection?.kind === 'nova') {
    center = (
      <NewConversationView
        profile={profile}
        onStarted={async (id) => {
          await reload()
          select({ kind: 'conversa', id })
        }}
        onOpenProfile={() => select({ kind: 'perfil' })}
        onNewProject={() => setDialog({ kind: 'novo-projeto' })}
        terminalOpen={terminalOpen}
        onToggleTerminal={termToggle}
      />
    )
  } else if (selection?.kind === 'perfil') {
    center = (
      <ProfileView profile={profile} variant={variant} jira={jira} terminalOpen={terminalOpen} onToggleTerminal={termToggle} />
    )
  } else if (selection?.kind === 'fontes') {
    center = (
      <FontsView
        variant={variant}
        current={font?.id}
        onChoose={(id) => setUi((u) => ({ ...u, font: id }))}
        terminalOpen={terminalOpen}
        onToggleTerminal={termToggle}
      />
    )
  } else if (selection?.kind === 'identidades') {
    center = (
      <VariantsView current={variant.id} onChoose={setVariant} terminalOpen={terminalOpen} onToggleTerminal={termToggle} />
    )
  } else {
    center = <WelcomeView profile={profile} variant={variant} terminalOpen={terminalOpen} onToggleTerminal={termToggle} />
  }

  // Conversa arquivada não tem terminal (o shell fechou no "Pronto, acabamos").
  const termConversation =
    found && !found.conversation.closedAt && !found.project.archived.some((c) => c.id === found.conversation.id)
      ? (found.worker?.id ?? found.conversation.id)
      : undefined
  const pasta = found ? (found.worker?.pasta ?? found.conversation.pasta ?? found.project.pastas[0]) : undefined

  conversaAberta.current = found ? (found.worker?.id ?? found.conversation.id) : undefined

  return (
    <div
      className={`app profile-${profile.id} variant-${variant.id}`}
      style={{ ...variantStyle(variant, font), ['--accent' as string]: `var(--c-${profile.id})` }}
    >
      <aside className="rail" aria-label="Perfis">
        <div className="rail-drag" />
        {profiles.map((p) => {
          const n = waitingCount(p)
          const working = isWorking(p)
          const active = p.id === profile.id
          return (
            <button
              key={p.id}
              className={`rail-profile ${active ? 'active' : ''} ${working ? 'working' : ''}`}
              onClick={() => setUi((u) => ({ ...u, profile: p.id }))}
              title={`${p.name}${working ? ' · trabalhando' : ''}${n ? ` · ${n} esperando você` : ''}`}
              style={{ ['--pc' as string]: `var(--c-${p.id})` }}
            >
              <span className="rail-pill" aria-hidden="true" />
              <span className="rail-icon">
                <Blob kind={variant.blob} seed={p.id === 'pessoal' ? 5 : 13} color={`var(--c-${p.id})`} className="rail-blob" drops={false} shine={working} />
                <span className="rail-initial">{p.initial}</span>
              </span>
              {n > 0 && (
                <span className="rail-badge" aria-label={`${n} esperando você`}>
                  {n}
                </span>
              )}
            </button>
          )
        })}
      </aside>

      <Sidebar
        profile={profile}
        projects={projects}
        selection={selection}
        onSelect={select}
        collapsed={toggles}
        onToggle={toggle}
        onReorderProjects={(ids) => updateOrder({ ...order, projects: { ...order.projects, [profile.id]: ids } })}
        onReorderConversations={(projectId, ids) =>
          updateOrder({ ...order, conversations: { ...order.conversations, [projectId]: ids } })
        }
        onNewConversation={newConversation}
        onMoveConversation={(id, projectId, index) => void moveConversation(id, projectId, index)}
        onOpenSettings={(projectId) => setDialog({ kind: 'projeto', projectId })}
        header={
          <div className="sidebar-head">
            <button className="sidebar-brand" onClick={() => select({ kind: 'inicio' })} title="Início">
              <Wordmark variant={variant} size={19} />
            </button>
            <div className="sidebar-profile">
              <button
                className={`sidebar-profile-name ${selection?.kind === 'perfil' ? 'on' : ''}`}
                onClick={() => select({ kind: 'perfil' })}
                title={`Perfil ${profile.name}: conta, pastas-raiz e instruções`}
              >
                {profile.name}
                {profile.account.conectada === false && (
                  <span className="profile-warn" title="Conta do Claude não conectada" aria-label="Conta não conectada" />
                )}
                <Settings2 size={13} className="sidebar-profile-gear" />
              </button>
              <button
                className={`icon-btn new-conv ${selection?.kind === 'nova' ? 'on' : ''}`}
                title={`Nova conversa em ${profile.name}: escreva e o app escolhe o projeto`}
                aria-label="Nova conversa"
                onClick={() => select({ kind: 'nova' })}
              >
                <Plus size={16} />
              </button>
            </div>
            {!connected && <div className="engine-off">Motor desconectado; reconectando…</div>}
          </div>
        }
      />

      {center}

      {terminalOpen && (
        <RightPanel
          conversationId={termConversation}
          pasta={pasta}
          arquivos={arquivos}
          aba={aba}
          onAba={setAba}
          onFecharArquivo={(key) => {
            setArquivos((list) => list.filter((a) => a.key !== key))
            setAba((cur) => (cur === key ? ABA_TERMINAL : cur))
          }}
          onAbrirArquivo={(caminho) =>
            window.dispatchEvent(new CustomEvent('paulooza:abrir-arquivo', { detail: { caminho, conversationId: termConversation } }))
          }
          onClose={termToggle}
        />
      )}

      <span className="app-version" title={`Paulooza ${__PAULOOZA_VERSION__} · build de ${__PAULOOZA_BUILD_DATE__}`}>
        {__PAULOOZA_VERSION__}
      </span>

      {dialog?.kind === 'agente' && (
        <AgenteDialog
          profile={profile}
          onClose={() => setDialog(null)}
          onSaved={async (id) => {
            await reload()
            setUi((u) => ({
              ...u,
              toggles: u.toggles.filter((k) => k !== `p:${profile.id}-agentes`),
              selection: { ...u.selection, [u.profile]: { kind: 'conversa', id } }
            }))
          }}
        />
      )}
      {dialog?.kind === 'novo-projeto' && (
        <NewProjectDialog
          profileName={profile.name}
          onClose={() => setDialog(null)}
          onCreate={async (name) => {
            const project = await client.createProject(profile.id, name)
            await reload()
            setDialog({ kind: 'projeto', projectId: project.id })
          }}
        />
      )}
      {settingsProject && (
        <ProjectSettingsDialog
          project={settingsProject}
          profileId={profile.id}
          profileName={profile.name}
          profileRoots={profile.roots}
          onClose={() => setDialog(null)}
          onSave={async (settings) => {
            await client.updateProject(settingsProject.id, settings)
            await reload()
            setDialog(null)
          }}
        />
      )}
    </div>
  )
}
