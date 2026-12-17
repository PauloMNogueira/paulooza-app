import { useEffect, useState, type ReactElement, type ReactNode } from 'react'
import {
  DndContext,
  PointerSensor,
  KeyboardSensor,
  closestCenter,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AlarmClock, Archive, ChevronDown, ChevronRight, LayoutDashboard, Plus, Settings2, SquareKanban, WandSparkles } from 'lucide-react'
import { useClient, type Conversation, type Profile, type Project } from '@/api'
import { sameSelection, type Selection } from '@/state'
import { StatusIcon, voltaTexto } from './StatusIcon'
import { UsageFooter } from './UsageFooter'

interface Props {
  profile: Profile
  projects: Project[]
  selection?: Selection
  onSelect: (s: Selection) => void
  collapsed: Set<string>
  onToggle: (key: string) => void
  onReorderProjects: (ids: string[]) => void
  onReorderConversations: (projectId: string, ids: string[]) => void
  /** Arrastar a conversa para outro projeto (no lugar de `index`, ou no fim). */
  onMoveConversation: (conversationId: string, projectId: string, index?: number) => void
  onNewConversation: (projectId: string) => void
  onOpenSettings: (projectId: string) => void
  header: ReactNode
}

// Projeto só cai entre projetos. Conversa cai entre conversas (de qualquer projeto do perfil)
// ou no título de um projeto, que leva para o fim dele.
const sameKindCollision: CollisionDetection = (args) => {
  const data = args.active.data.current as { type: string; projectId?: string } | undefined
  if (data?.type === 'conversation') {
    const headers = args.droppableContainers.filter((c) => c.data.current?.type === 'project-target')
    const overHeader = headers.find((c) => {
      const r = args.droppableRects.get(c.id)
      const p = args.pointerCoordinates
      return r && p && p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom
    })
    if (overHeader) return [{ id: overHeader.id, data: { droppableContainer: overHeader, value: 0 } }]
    const convs = args.droppableContainers.filter((c) => c.data.current?.type === 'conversation')
    return closestCenter({ ...args, droppableContainers: convs })
  }
  const droppableContainers = args.droppableContainers.filter((c) => {
    const d = c.data.current as { type: string; projectId?: string } | undefined
    return d?.type === data?.type && d?.projectId === data?.projectId
  })
  return closestCenter({ ...args, droppableContainers })
}

export function Sidebar(props: Props): ReactElement {
  const { profile, projects, onReorderProjects, onReorderConversations, onMoveConversation } = props
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  const movable = projects.filter((p) => !p.fixed)
  const agentes = projects.filter((p) => p.agentes)
  const fixed = projects.filter((p) => p.fixed && !p.agentes)

  function onDragEnd(e: DragEndEvent): void {
    const { active, over } = e
    if (!over || active.id === over.id) return
    const a = active.data.current as { type: string; projectId?: string }
    if (a.type === 'project') {
      const ids = movable.map((p) => p.id)
      onReorderProjects(arrayMove(ids, ids.indexOf(String(active.id)), ids.indexOf(String(over.id))))
    } else if (a.type === 'conversation' && a.projectId) {
      const convId = String(active.id).slice(2)
      const o = over.data.current as { type: string; projectId?: string } | undefined
      if (!o?.projectId) return
      if (o.type === 'project-target') {
        if (o.projectId !== a.projectId) onMoveConversation(convId, o.projectId)
        return
      }
      const target = projects.find((p) => p.id === o.projectId)
      if (!target) return
      const ids = target.conversations.map((c) => c.id)
      const to = ids.indexOf(String(over.id).slice(2))
      if (to < 0) return
      if (o.projectId !== a.projectId) {
        onMoveConversation(convId, target.id, to)
        return
      }
      const from = ids.indexOf(convId)
      if (from < 0) return
      onReorderConversations(target.id, arrayMove(ids, from, to))
    }
  }

  return (
    <nav className="sidebar" aria-label={`Projetos de ${profile.name}`}>
      {props.header}
      <div className="sidebar-scroll">
        {/* Configurações do Claude do perfil (SPEC seção 17): skills, agentes, MCPs e instruções. */}
        <button
          className={`row jira-row claude-row ${sameSelection(props.selection, { kind: 'claude' }) ? 'selected' : ''}`}
          onClick={() => props.onSelect({ kind: 'claude' })}
          title={`Skills, agentes, MCPs e instruções do Claude em ${profile.name}`}
        >
          <WandSparkles size={15} className="row-icon" />
          <span className="row-title">Claude</span>
        </button>
        {profile.id === 'trabalho' && (
          // Painel do Jira: item próprio do Trabalho, acima dos projetos (SPEC seção 15).
          <button
            className={`row jira-row ${sameSelection(props.selection, { kind: 'jira' }) ? 'selected' : ''}`}
            onClick={() => props.onSelect({ kind: 'jira' })}
            title="Meus cards do Jira"
          >
            <SquareKanban size={15} className="row-icon" />
            <span className="row-title">Jira</span>
          </button>
        )}
        <DndContext sensors={sensors} collisionDetection={sameKindCollision} onDragEnd={onDragEnd}>
          {agentes.map((p) => (
            <ProjectBlock key={p.id} project={p} {...props} />
          ))}
          <SortableContext items={movable.map((p) => p.id)} strategy={verticalListSortingStrategy}>
            {movable.map((p) => (
              <SortableProject key={p.id} project={p} {...props} />
            ))}
          </SortableContext>
          {fixed.map((p) => (
            <ProjectBlock key={p.id} project={p} {...props} />
          ))}
        </DndContext>
      </div>
      <UsageFooter profile={profile} />
    </nav>
  )
}

function SortableProject(props: Props & { project: Project }): ReactElement {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: props.project.id,
    data: { type: 'project' }
  })
  return (
    <div
      ref={setNodeRef}
      className={`project ${isDragging ? 'dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <ProjectBlock {...props} dragHandle={{ ...attributes, ...listeners }} />
    </div>
  )
}

function ProjectBlock({
  project,
  selection,
  onSelect,
  collapsed,
  onToggle,
  onNewConversation,
  onOpenSettings,
  dragHandle
}: Props & { project: Project; dragHandle?: Record<string, unknown> }): ReactElement {
  const isCollapsed = collapsed.has(`p:${project.id}`)
  const drop = useDroppable({ id: `t:${project.id}`, data: { type: 'project-target', projectId: project.id } })
  const activeData = drop.active?.data.current as { type?: string; projectId?: string } | undefined
  const dropHere = drop.isOver && activeData?.type === 'conversation' && activeData.projectId !== project.id
  const archivedOpen = collapsed.has(`a:${project.id}`) // aberto só se o Paulo abrir
  const Chevron = isCollapsed ? ChevronRight : ChevronDown
  const painelSel: Selection = { kind: 'painel', projectId: project.id }

  return (
    <section className={`project-block ${project.fixed ? 'fixed' : ''}`}>
      <div ref={drop.setNodeRef} className={`category ${dropHere ? 'drop-target' : ''}`} {...dragHandle}>
        <button className="category-toggle" onClick={() => onToggle(`p:${project.id}`)} aria-expanded={!isCollapsed}>
          <Chevron size={12} strokeWidth={2.5} />
          <span className="category-name">{project.name}</span>
        </button>
        <button
          className="icon-btn category-add"
          title={`Configurações de ${project.name}`}
          aria-label="Configurações do projeto"
          onClick={() => onOpenSettings(project.id)}
        >
          <Settings2 size={13} />
        </button>
        <button
          className="icon-btn category-add"
          title={project.agentes ? 'Novo agente automático' : `Nova conversa em ${project.name}`}
          aria-label={project.agentes ? 'Novo agente' : 'Nova conversa'}
          onClick={() => onNewConversation(project.id)}
        >
          <Plus size={14} />
        </button>
      </div>
      {!isCollapsed && (
        <div className="category-items">
          {project.agentes && project.conversations.length === 0 && (
            <button className="row agentes-empty" onClick={() => onNewConversation(project.id)}>
              <Plus size={14} className="row-icon" />
              <span className="row-title">Criar um agente que roda sozinho</span>
            </button>
          )}
          <SortableContext
            items={project.conversations.map((c) => `c:${c.id}`)}
            strategy={verticalListSortingStrategy}
          >
            {project.conversations.map((c) => (
              <SortableConversation
                key={c.id}
                conversation={c}
                projectId={project.id}
                selection={selection}
                onSelect={onSelect}
                collapsed={collapsed}
                onToggle={onToggle}
              />
            ))}
          </SortableContext>
          {!project.fixed && (
            <button
              className={`row painel-row ${sameSelection(selection, painelSel) ? 'selected' : ''}`}
              onClick={() => onSelect(painelSel)}
            >
              <LayoutDashboard size={15} className="row-icon" />
              <span className="row-title">Painel</span>
            </button>
          )}
          {/* Workers dos cards: pertencem ao Painel (SPEC 17b, 2a); clicar abre a conversa com eles. */}
          {!project.fixed && (project.painelWorkers?.length ?? 0) > 0 && (
            <div className="workers">
              {project.painelWorkers!.map((w, i) => {
                const wsel: Selection = { kind: 'conversa', id: w.id }
                return (
                  <button
                    key={w.id}
                    className={`row worker-row painel-worker-row ${sameSelection(selection, wsel) ? 'selected' : ''} ${w.status === 'esperando' ? 'attention' : ''}`}
                    onClick={() => onSelect(wsel)}
                    title={`${w.title}${w.agente ? ` · ${w.agente}` : ''}`}
                  >
                    <span className={`tree ${i === project.painelWorkers!.length - 1 ? 'last' : ''}`} aria-hidden="true" />
                    <StatusIcon status={w.status} size={13} />
                    <span className="row-title">{w.title}</span>
                  </button>
                )
              })}
            </div>
          )}
          {project.archived.length > 0 && (
            <>
              <button className="row archived-row" onClick={() => onToggle(`a:${project.id}`)} aria-expanded={archivedOpen}>
                <Archive size={14} className="row-icon" />
                <span className="row-title">Arquivadas</span>
                <span className="row-meta">{project.archived.length}</span>
                {archivedOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
              </button>
              {archivedOpen &&
                project.archived.map((c) => (
                  <button
                    key={c.id}
                    className={`row archived ${sameSelection(selection, { kind: 'conversa', id: c.id }) ? 'selected' : ''}`}
                    onClick={() => onSelect({ kind: 'conversa', id: c.id })}
                  >
                    <span className="row-indent" />
                    <span className="row-title">{c.title}</span>
                  </button>
                ))}
            </>
          )}
        </div>
      )}
    </section>
  )
}

function SortableConversation({
  conversation: c,
  projectId,
  selection,
  onSelect,
  collapsed,
  onToggle
}: {
  conversation: Conversation
  projectId: string
  selection?: Selection
  onSelect: (s: Selection) => void
  collapsed: Set<string>
  onToggle: (key: string) => void
}): ReactElement {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: `c:${c.id}`,
    data: { type: 'conversation', projectId }
  })
  const [hover, setHover] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const workersOpen = !collapsed.has(`w:${c.id}`)
  const hasWorkers = (c.workers?.length ?? 0) > 0
  const sel: Selection = { kind: 'conversa', id: c.id }

  return (
    <div
      ref={setNodeRef}
      className={`conv ${isDragging ? 'dragging' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
    >
      <div
        className={`row ${sameSelection(selection, sel) ? 'selected' : ''} ${c.status === 'esperando' ? 'attention' : ''}`}
        onClick={() => !renaming && onSelect(sel)}
        onKeyDown={(e) => !renaming && e.key === 'Enter' && onSelect(sel)}
        {...(renaming ? {} : attributes)}
        {...(renaming ? {} : listeners)}
      >
        <StatusIcon status={c.status} />
        {renaming ? (
          <RenameInput title={c.title} conversationId={c.id} onDone={() => setRenaming(false)} />
        ) : (
          <span
            className="row-title"
            title="Dois cliques para renomear"
            onDoubleClick={(e) => {
              e.stopPropagation()
              setRenaming(true)
            }}
          >
            {c.title}
          </span>
        )}
        {c.lembretes?.length ? (
          <span
            className="row-reminder"
            aria-label={`${c.lembretes.length} lembrete(s)`}
            title={c.lembretes.map((r) => `${r.quando}: ${r.pedido}`).join('\n')}
          >
            <AlarmClock size={12} aria-hidden="true" />
          </span>
        ) : null}
        {c.status === 'pausado' && c.voltaAs && <span className="row-meta">{voltaTexto(c.voltaAs)}</span>}
        {c.automatico && !c.automatico.ativo && <span className="row-meta">pausado</span>}
        {c.status === 'esperando' && c.pendentes ? <span className="badge">{c.pendentes}</span> : null}
        {hasWorkers && (
          <button
            className={`icon-btn workers-toggle ${hover || !workersOpen ? 'visible' : ''}`}
            title={workersOpen ? 'Recolher workers' : `Mostrar ${c.workers!.length} workers`}
            onClick={(e) => {
              e.stopPropagation()
              onToggle(`w:${c.id}`)
            }}
          >
            {workersOpen ? <ChevronDown size={12} /> : <span className="workers-count">{c.workers!.length}</span>}
          </button>
        )}
      </div>
      {hasWorkers && workersOpen && (
        <div className="workers">
          {c.workers!.map((w, i) => {
            const wsel: Selection = { kind: 'worker', id: w.id, parentId: c.id }
            return (
              <button
                key={w.id}
                className={`row worker-row ${sameSelection(selection, wsel) ? 'selected' : ''}`}
                onClick={() => onSelect(wsel)}
              >
                <span className={`tree ${i === c.workers!.length - 1 ? 'last' : ''}`} aria-hidden="true" />
                <StatusIcon status={w.status} size={13} />
                <span className="row-title">{w.title}</span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function RenameInput({
  title,
  conversationId,
  onDone
}: {
  title: string
  conversationId: string
  onDone: () => void
}): ReactElement {
  const client = useClient()
  const [value, setValue] = useState(title)
  useEffect(() => setValue(title), [title])
  const commit = (): void => {
    onDone()
    const t = value.trim()
    if (t && t !== title) void client.renameConversation(conversationId, t).catch(() => {})
  }
  return (
    <input
      className="row-rename"
      autoFocus
      value={value}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => setValue(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onBlur={commit}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') commit()
        if (e.key === 'Escape') onDone()
      }}
    />
  )
}
