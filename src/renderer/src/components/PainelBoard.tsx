// Quadro do Painel do projeto (SPEC seção 14). O Paulo arrasta, cria, edita e exclui tarefas
// direto aqui, sem passar pelo Claude. Cards de worker são automáticos: abrem o worker, não arrastam.
// Fluxo pelo Painel (SPEC 17b, 2a): o card mostra a etapa, o worker ligado (clicar abre) e o arquivo.
import { useState, type FormEvent, type KeyboardEvent, type ReactElement, type ReactNode } from 'react'
import {
  closestCorners,
  DndContext,
  pointerWithin,
  KeyboardSensor,
  PointerSensor,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragEndEvent
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { ArrowRight, Bot, CornerDownRight, FileText, Folder, GitBranch, GitMerge, Layers, MoreHorizontal, Pencil, Plus, Trash2 } from 'lucide-react'
import { useClient, type Painel, type PainelCard, type PainelColuna } from '@/api'
import { aplicarMovimento, colTarget, destinoDoArraste } from '@/painel-dnd'
import { Menu } from './Menu'
import { STATUS_LABEL, StatusIcon } from './StatusIcon'

type Coluna = Painel['colunas'][number]

/** Sob o ponteiro: um card ganha da coluna; espaço vazio da coluna = fim dela. Fora de tudo: o mais perto. */
const colisao: CollisionDetection = (args) => {
  const sob = pointerWithin(args)
  const cards = sob.filter((c) => !String(c.id).startsWith('col:'))
  if (cards.length) return cards
  if (sob.length) return sob
  return closestCorners(args)
}

export function PainelBoard({
  painel,
  onChange,
  onOpenWorker,
  onOpenConversation,
  pan
}: {
  painel: Painel
  /** Quadro novo (na hora, antes do motor; e de novo com a resposta dele). */
  onChange: (p: Painel) => void
  onOpenWorker: (id: string, parentId: string) => void
  /** Worker ligado a um card. */
  onOpenConversation: (id: string) => void
  pan: { ref: (el: HTMLElement | null) => void; ready: boolean; panning: boolean }
}): ReactElement {
  const client = useClient()
  const [error, setError] = useState<string>()
  const [criando, setCriando] = useState<PainelColuna>()

  const run = (p: Promise<Painel>, antes?: Painel): void => {
    setError(undefined)
    p.then(onChange).catch((e: unknown) => {
      if (antes) onChange(antes)
      setError(e instanceof Error ? e.message : String(e))
    })
  }

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )
  const onDragEnd = (e: DragEndEvent): void => {
    if (!e.over) return
    const ativo = String(e.active.id)
    const d = destinoDoArraste(painel.colunas, ativo, String(e.over.id))
    if (!d) return
    onChange({ ...painel, colunas: aplicarMovimento(painel.colunas, ativo, d.coluna, d.posicao) })
    run(client.editarTarefaPainel(painel.projectId, ativo, d), painel)
  }

  const mover = (card: PainelCard, coluna: PainelColuna): void => {
    const n = painel.colunas.find((c) => c.id === coluna)!.cards.filter((k) => k.tipo === 'tarefa').length
    onChange({ ...painel, colunas: aplicarMovimento(painel.colunas, card.id, coluna, n) })
    run(client.editarTarefaPainel(painel.projectId, card.id, { coluna }), painel)
  }

  return (
    <>
      {error && <p className="form-error board-error">{error}</p>}
      <DndContext sensors={sensors} collisionDetection={colisao} onDragEnd={onDragEnd}>
        <div ref={pan.ref} className={`board board-scroll ${pan.ready ? 'pan-ready' : ''} ${pan.panning ? 'panning' : ''}`}>
          {painel.colunas.map((col) => (
            <PainelColumn key={col.id} col={col} onAdd={() => setCriando(col.id)}>
              {criando === col.id && (
                <TarefaForm
                  submitLabel="Criar"
                  onCancel={() => setCriando(undefined)}
                  onSubmit={(titulo, resumo) => {
                    setCriando(undefined)
                    run(client.criarTarefaPainel(painel.projectId, { titulo, resumo, coluna: col.id, posicao: 0 }))
                  }}
                />
              )}
              {col.cards
                .filter((c) => c.tipo === 'worker')
                .map((card) => (
                  <WorkerCard key={card.id} card={card} onOpen={onOpenWorker} />
                ))}
              <SortableContext items={col.cards.filter((c) => c.tipo === 'tarefa').map((c) => c.id)} strategy={verticalListSortingStrategy}>
                {col.cards
                  .filter((c) => c.tipo === 'tarefa')
                  .map((card) => (
                    <TarefaCard
                      key={card.id}
                      card={card}
                      coluna={col.id}
                      colunas={painel.colunas}
                      etapas={painel.etapas ?? []}
                      onOpen={onOpenConversation}
                      onMove={(c) => mover(card, c)}
                      onEtapa={(etapa) => run(client.editarTarefaPainel(painel.projectId, card.id, { etapa }))}
                      onSave={(titulo, resumo, base, arquivo) =>
                        run(client.editarTarefaPainel(painel.projectId, card.id, { titulo, resumo: resumo ?? '', base: base ?? '', arquivo: arquivo ?? '' }))
                      }
                      onDelete={() => {
                        onChange({ ...painel, colunas: painel.colunas.map((c) => ({ ...c, cards: c.cards.filter((k) => k.id !== card.id) })) })
                        run(client.excluirTarefaPainel(painel.projectId, card.id), painel)
                      }}
                    />
                  ))}
              </SortableContext>
            </PainelColumn>
          ))}
        </div>
      </DndContext>
    </>
  )
}

function PainelColumn({ col, onAdd, children }: { col: Coluna; onAdd: () => void; children: ReactNode }): ReactElement {
  const { setNodeRef, isOver } = useDroppable({ id: colTarget(col.id) })
  return (
    <div ref={setNodeRef} className={`board-col col-${col.id} ${isOver ? 'over' : ''}`}>
      <h2 className="board-col-head">
        <span className="board-dot" aria-hidden="true" />
        {col.nome}
        <span className="board-n">{col.cards.length}</span>
        <button className="icon-btn board-add" title={`Nova tarefa em ${col.nome}`} aria-label={`Nova tarefa em ${col.nome}`} onClick={onAdd}>
          <Plus size={14} />
        </button>
      </h2>
      {children}
    </div>
  )
}

function WorkerCard({ card, onOpen }: { card: PainelCard; onOpen: (id: string, parentId: string) => void }): ReactElement {
  const w = card.worker!
  return (
    <button className="board-card is-worker" onClick={() => onOpen(w.conversaId, w.parentId)} title="Abrir o worker (a coluna é automática)">
      <div className="bc-top">
        <StatusIcon status={w.status} size={13} />
        <span className="bc-title">{card.titulo}</span>
      </div>
      <div className="bc-agent">
        <Bot size={12} /> {w.agente ?? 'Claude'} · {STATUS_LABEL[w.status]}
      </div>
      {card.resumo && <p className="bc-resumo">{card.resumo}</p>}
      <div className="bc-meta">
        {w.pasta && (
          <span>
            <Folder size={12} /> {w.pasta}
          </span>
        )}
        {w.branch && (
          <span title={w.branch}>
            <GitBranch size={12} /> {w.branch}
          </span>
        )}
      </div>
    </button>
  )
}

function TarefaCard({
  card,
  coluna,
  colunas,
  etapas,
  onOpen,
  onMove,
  onEtapa,
  onSave,
  onDelete
}: {
  card: PainelCard
  coluna: PainelColuna
  colunas: Coluna[]
  etapas: { id: string; nome: string }[]
  onOpen: (conversationId: string) => void
  onMove: (c: PainelColuna) => void
  onEtapa: (etapa: string) => void
  onSave: (titulo: string, resumo?: string, base?: string, arquivo?: string) => void
  onDelete: () => void
}): ReactElement {
  const [modo, setModo] = useState<'ver' | 'editar' | 'excluir'>('ver')
  const [menu, setMenu] = useState<HTMLElement | null>(null)
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: card.id, disabled: modo !== 'ver' })

  if (modo === 'editar')
    return (
      <div ref={setNodeRef}>
        <TarefaForm
          titulo={card.titulo}
          resumo={card.resumo}
          base={card.base ?? ''}
          arquivo={card.arquivo ?? ''}
          comBase={!!card.etapa}
          submitLabel="Salvar"
          onCancel={() => setModo('ver')}
          onSubmit={(t, r, b, a) => {
            setModo('ver')
            if (t !== card.titulo || (r ?? '') !== (card.resumo ?? '') || (b ?? '') !== (card.base ?? '') || (a ?? '') !== (card.arquivo ?? '')) onSave(t, r, b, a)
          }}
        />
      </div>
    )

  const ligado = card.ligado
  const parar = { onPointerDown: (e: { stopPropagation: () => void }) => e.stopPropagation(), onKeyDown: (e: { stopPropagation: () => void }) => e.stopPropagation() }
  const abrirArquivo = (): void => {
    window.dispatchEvent(new CustomEvent('paulooza:abrir-arquivo', { detail: { caminho: card.arquivo, conversationId: ligado?.conversaId } }))
  }
  return (
    <div
      ref={setNodeRef}
      className={`board-card is-tarefa ${isDragging ? 'dragging' : ''} ${ligado ? 'has-worker' : ''} ${card.conflito ? 'has-conflito' : ''}`}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      onClick={() => ligado && modo === 'ver' && onOpen(ligado.conversaId)}
      title={ligado ? 'Abrir o worker deste card' : undefined}
      aria-label={card.titulo}
    >
      {(card.etapa || card.conflito || card.assunto) && (
        <div className="bc-etapa">
          {card.etapa && (
            <span className="bc-etapa-nome">
              <Layers size={11} /> {card.etapa.nome}
            </span>
          )}
          {card.assunto && (
            <span className="bc-assunto" title={`Task do trabalho "${card.assunto}"`}>
              <CornerDownRight size={11} /> {card.assunto}
            </span>
          )}
          {card.conflito && (
            <span className="bc-conflito" title="O merge na branch base deu conflito; o worker foi avisado.">
              <GitMerge size={11} /> conflito
            </span>
          )}
        </div>
      )}
      <div className="bc-top">
        <span className="bc-title">{card.titulo}</span>
        <button
          className="icon-btn bc-more"
          aria-label={`Mais ações para ${card.titulo}`}
          title="Editar, mover ou excluir"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            setMenu(e.currentTarget)
          }}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>
      {card.resumo && <p className="bc-resumo">{card.resumo}</p>}
      {(ligado || card.arquivo || card.base) && (
        <div className="bc-meta bc-fluxo">
          {ligado && (
            <span className="bc-ligado">
              <StatusIcon status={ligado.status} size={12} /> {ligado.agente ?? 'Claude'} · {STATUS_LABEL[ligado.status]}
            </span>
          )}
          {card.base && (
            <span title={`Juntado na ${card.base} ao aprovar`}>
              <GitBranch size={12} /> {card.base}
            </span>
          )}
          {card.arquivo && (
            <button
              className="bc-arquivo"
              title={card.arquivo}
              {...parar}
              onClick={(e) => {
                e.stopPropagation()
                abrirArquivo()
              }}
            >
              <FileText size={12} /> Abrir arquivo
            </button>
          )}
        </div>
      )}
      {modo === 'excluir' && (
        <div className="bc-confirm" {...parar} onClick={(e) => e.stopPropagation()}>
          <span>Excluir esta tarefa?</span>
          <button className="btn btn-small" onClick={() => setModo('ver')}>
            Cancelar
          </button>
          <button className="btn btn-small btn-danger" onClick={onDelete} autoFocus>
            Excluir
          </button>
        </div>
      )}
      {menu && (
        <Menu
          anchor={menu}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Editar', icon: <Pencil size={14} />, onSelect: () => setModo('editar') },
            ...colunas
              .filter((c) => c.id !== coluna)
              .map((c) => ({ label: `Mover para ${c.nome}`, icon: <ArrowRight size={14} />, onSelect: () => onMove(c.id) })),
            ...etapas
              .filter((e) => e.id !== card.etapa?.id)
              .map((e) => ({ label: `Etapa ${e.nome}`, icon: <Layers size={14} />, onSelect: () => onEtapa(e.id) })),
            ...(card.etapa ? [{ label: 'Sem etapa (tarefa simples)', icon: <Layers size={14} />, onSelect: () => onEtapa('') }] : []),
            { label: 'Excluir', icon: <Trash2 size={14} />, onSelect: () => setModo('excluir') }
          ]}
        />
      )}
    </div>
  )
}

/** Título, resumo e branch base (opcionais). Enter cria/salva, Esc cancela; no resumo, Enter quebra a linha. */
function TarefaForm({
  titulo: t0 = '',
  resumo: r0 = '',
  base: b0 = '',
  arquivo: a0,
  comBase = false,
  submitLabel,
  onSubmit,
  onCancel
}: {
  titulo?: string
  resumo?: string
  base?: string
  /** Arquivo .md ligado; só aparece na edição (undefined = sem o campo). */
  arquivo?: string
  /** Mostra o campo da branch base (cards com etapa). */
  comBase?: boolean
  submitLabel: string
  onSubmit: (titulo: string, resumo?: string, base?: string, arquivo?: string) => void
  onCancel: () => void
}): ReactElement {
  const [titulo, setTitulo] = useState(t0)
  const [resumo, setResumo] = useState(r0)
  const [base, setBase] = useState(b0)
  const [arquivo, setArquivo] = useState(a0 ?? '')
  const submit = (e?: FormEvent): void => {
    e?.preventDefault()
    if (!titulo.trim()) return
    onSubmit(titulo.trim(), resumo.trim() || undefined, base.trim() || undefined, a0 === undefined ? undefined : arquivo.trim() || undefined)
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      onCancel()
    }
  }
  return (
    <form className="board-card bc-form" onSubmit={submit} onKeyDown={onKey}>
      <input
        className="input bc-input"
        placeholder="Título da tarefa"
        value={titulo}
        onChange={(e) => setTitulo(e.target.value)}
        maxLength={200}
        autoFocus
        aria-label="Título da tarefa"
      />
      <textarea
        className="input bc-input bc-textarea"
        placeholder="Resumo (opcional)"
        value={resumo}
        onChange={(e) => setResumo(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
        }}
        rows={2}
        maxLength={2000}
        aria-label="Resumo"
      />
      {comBase && (
        <input
          className="input bc-input mono"
          placeholder="Branch base (vazio = a do projeto)"
          value={base}
          onChange={(e) => setBase(e.target.value)}
          maxLength={100}
          aria-label="Branch base"
        />
      )}
      {a0 !== undefined && (
        <input
          className="input bc-input mono"
          placeholder="Arquivo .md ligado (caminho completo)"
          value={arquivo}
          onChange={(e) => setArquivo(e.target.value)}
          maxLength={500}
          aria-label="Arquivo .md ligado"
        />
      )}
      <div className="bc-form-actions">
        <button type="button" className="btn btn-small" onClick={onCancel}>
          Cancelar
        </button>
        <button type="submit" className="btn btn-small btn-primary" disabled={!titulo.trim()}>
          {submitLabel}
        </button>
      </div>
    </form>
  )
}
