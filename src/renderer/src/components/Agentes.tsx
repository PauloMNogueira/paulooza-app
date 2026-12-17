// Agentes automáticos (SPEC seção 16): formulário de criar/editar, botões do topo da conversa
// do agente e a linha de cada execução (recolhida quando não houve novidade).
import { useEffect, useState, type FormEvent, type ReactElement } from 'react'
import { BellRing, ChevronDown, ChevronRight, CircleAlert, Folder, FolderPlus, Loader, Pause, Pencil, Play, Trash2, X } from 'lucide-react'
import { useClient, type Agenda, type AgenteInput, type Conversation, type Message, type ModelOption, type Profile } from '@/api'
import { Modal } from './Dialogs'

type Quando = 'intervalo' | 'horario'

const MINUTOS = [5, 10, 15, 30, 60, 120, 240, 480, 1440]
const minutosLabel = (n: number): string => (n % 1440 === 0 ? `${n / 1440} dia` : n % 60 === 0 ? `${n / 60} h` : `${n} min`)

/** Criar ou editar um agente. */
export function AgenteDialog({
  profile,
  conversation,
  onClose,
  onSaved
}: {
  profile: Profile
  /** Editando este agente; sem ele, cria um novo. */
  conversation?: Conversation
  onClose: () => void
  onSaved?: (conversationId: string) => void
}): ReactElement {
  const client = useClient()
  const a = conversation?.automatico
  const [nome, setNome] = useState(conversation?.title ?? '')
  const [instrucoes, setInstrucoes] = useState(a?.instrucoes ?? '')
  const [quando, setQuando] = useState<Quando>(a?.agenda.horario ? 'horario' : 'intervalo')
  const [minutos, setMinutos] = useState(a?.agenda.aCadaMin ?? 30)
  const [horario, setHorario] = useState(a?.agenda.horario ?? '08:30')
  const [diasUteis, setDiasUteis] = useState(a?.agenda.diasUteis ?? false)
  const [pasta, setPasta] = useState(a?.pasta ?? '')
  const [agente, setAgente] = useState(conversation?.agente ?? '')
  const [modelo, setModelo] = useState(conversation?.modelo ?? '')
  const [agentes, setAgentes] = useState<{ name: string; description: string }[]>([])
  const [modelos, setModelos] = useState<ModelOption[]>([])
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    client
      .getClaudeConfig(profile.id)
      .then((c) => setAgentes(c.agentes.map((x) => ({ name: x.name, description: x.description }))))
      .catch(() => {})
    client
      .listModels(profile.id)
      .then((l) => setModelos(l.filter((m) => !m.outro || m.value === conversation?.modelo)))
      .catch(() => {})
  }, [client, profile.id, conversation?.modelo])

  const agenda: Agenda = quando === 'intervalo' ? { aCadaMin: minutos, diasUteis } : { horario, diasUteis }
  const canSave = !!nome.trim() && !!instrucoes.trim() && !saving

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!canSave) return
    setSaving(true)
    setError(undefined)
    const input: AgenteInput = { nome: nome.trim(), instrucoes: instrucoes.trim(), agenda, pasta, agente, modelo }
    try {
      if (conversation) {
        await client.updateAgente(conversation.id, input)
        onSaved?.(conversation.id)
      } else {
        const c = await client.createAgente(profile.id, input)
        onSaved?.(c.id)
      }
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setSaving(false)
    }
  }

  const excluir = async (): Promise<void> => {
    if (!conversation) return
    setSaving(true)
    try {
      await client.closeConversation(conversation.id, 'apagar')
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setSaving(false)
    }
  }

  return (
    <Modal title={conversation ? `Agente ${conversation.title}` : `Novo agente em ${profile.name}`} onClose={onClose}>
      <form onSubmit={submit} className="modal-body agente-form">
        <label className="field">
          <span className="field-label">Nome</span>
          <input autoFocus={!conversation} className="input" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Meus cards no Jira" />
        </label>
        <label className="field">
          <span className="field-label">O que fazer em cada execução</span>
          <textarea
            className="input textarea"
            rows={5}
            value={instrucoes}
            onChange={(e) => setInstrucoes(e.target.value)}
            placeholder="Ex.: Veja os cards do Jira atribuídos a mim. Se algum mudou de status ou ganhou comentário novo desde a última vez, me avise com a chave e o que mudou."
          />
          <span className="field-help">
            Cada execução começa do zero e recebe a memória curta do agente. Ele só te avisa (e o Mac notifica) quando encontrar algo.
          </span>
        </label>

        <fieldset className="field">
          <legend className="field-label">Quando</legend>
          <div className="agenda-row">
            <label className={`radio compact ${quando === 'intervalo' ? 'checked' : ''}`}>
              <input type="radio" name="quando" checked={quando === 'intervalo'} onChange={() => setQuando('intervalo')} />
              <span className="radio-label">A cada</span>
              <select className="input select" value={minutos} disabled={quando !== 'intervalo'} onChange={(e) => setMinutos(Number(e.target.value))}>
                {[...new Set([...MINUTOS, minutos])]
                  .sort((x, y) => x - y)
                  .map((n) => (
                    <option key={n} value={n}>
                      {minutosLabel(n)}
                    </option>
                  ))}
              </select>
            </label>
            <label className={`radio compact ${quando === 'horario' ? 'checked' : ''}`}>
              <input type="radio" name="quando" checked={quando === 'horario'} onChange={() => setQuando('horario')} />
              <span className="radio-label">Todo dia às</span>
              <input className="input time" type="time" value={horario} disabled={quando !== 'horario'} onChange={(e) => setHorario(e.target.value)} />
            </label>
          </div>
          <label className="check">
            <input type="checkbox" checked={diasUteis} onChange={(e) => setDiasUteis(e.target.checked)} />
            Só em dias úteis (segunda a sexta)
          </label>
        </fieldset>

        <div className="field">
          <span className="field-label">Pasta (opcional)</span>
          <div className="field-row">
            {pasta ? (
              <span className="folder-item grow">
                <Folder size={14} />
                <span className="mono folder-path">{pasta}</span>
                <button type="button" className="icon-btn" aria-label="Tirar a pasta" onClick={() => setPasta('')}>
                  <X size={13} />
                </button>
              </span>
            ) : (
              <span className="field-help grow">Sem pasta: roda numa pasta temporária (bom para Jira, e-mail, web).</span>
            )}
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const chosen = await window.paulooza?.chooseFolder(pasta || profile.roots[0])
                if (chosen) setPasta(chosen)
              }}
            >
              <FolderPlus size={14} /> Escolher…
            </button>
          </div>
        </div>

        <div className="field-row two">
          <label className="field grow">
            <span className="field-label">Rodar como</span>
            <select className="input select" value={agente} onChange={(e) => setAgente(e.target.value)}>
              <option value="">Claude</option>
              {agentes.map((x) => (
                <option key={x.name} value={x.name} title={x.description}>
                  {x.name}
                </option>
              ))}
              {agente && !agentes.some((x) => x.name === agente) && <option value={agente}>{agente}</option>}
            </select>
          </label>
          <label className="field grow">
            <span className="field-label">Modelo</span>
            <select className="input select" value={modelo} onChange={(e) => setModelo(e.target.value)}>
              {modelos.length === 0 && <option value="">Padrão da conta</option>}
              {modelos.map((m) => (
                <option key={m.value || 'padrao'} value={m.value}>
                  {m.nome}
                </option>
              ))}
            </select>
          </label>
        </div>

        {error && <p className="form-error">{error}</p>}
        <footer className="modal-foot">
          {conversation &&
            (confirmDelete ? (
              <span className="delete-confirm">
                Excluir o agente?
                <button type="button" className="btn btn-danger" disabled={saving} onClick={() => void excluir()}>
                  Excluir
                </button>
                <button type="button" className="btn" onClick={() => setConfirmDelete(false)}>
                  Não
                </button>
              </span>
            ) : (
              <button type="button" className="btn btn-quiet" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={14} /> Excluir agente
              </button>
            ))}
          <span className="grow" />
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!canSave}>
            {conversation ? 'Salvar' : 'Criar agente'}
          </button>
        </footer>
      </form>
    </Modal>
  )
}

/** Botões do topo na conversa de um agente: rodar agora, pausar/retomar, editar. */
export function AgenteActions({
  conversation,
  busy,
  live,
  onEdit
}: {
  conversation: Conversation
  busy: boolean
  live: boolean
  onEdit: () => void
}): ReactElement {
  const client = useClient()
  const a = conversation.automatico!
  const [error, setError] = useState<string>()
  const act = (fn: () => Promise<void>) => async (): Promise<void> => {
    setError(undefined)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <span className="agente-actions">
      {error && (
        <span className="form-error" title={error}>
          <CircleAlert size={13} />
        </span>
      )}
      <button
        className="btn btn-small"
        disabled={!live || busy}
        title={busy ? 'O agente está rodando' : 'Roda uma vez agora (a agenda continua igual)'}
        onClick={act(() => client.runAgente(conversation.id))}
      >
        <Play size={13} /> Rodar agora
      </button>
      <button
        className="btn btn-small"
        disabled={!live}
        title={a.ativo ? 'Para de rodar sozinho até você retomar' : 'Volta a rodar no horário'}
        onClick={act(() => client.updateAgente(conversation.id, { ativo: !a.ativo }))}
      >
        {a.ativo ? <Pause size={13} /> : <Play size={13} />} {a.ativo ? 'Pausar' : 'Retomar'}
      </button>
      <button className="icon-btn" disabled={!live} title="Editar o agente" aria-label="Editar o agente" onClick={onEdit}>
        <Pencil size={14} />
      </button>
    </span>
  )
}

/** "a cada 30 min · próxima às 10:30" ou "pausado". */
export function agendaLinha(c: Conversation): string {
  const a = c.automatico!
  if (!a.ativo) return `${a.agendaTexto} · pausado`
  return a.proximo ? `${a.agendaTexto} · próxima ${a.proximo}` : a.agendaTexto
}

/** Linha que abre uma execução; recolhe as mensagens dela quando não houve novidade. */
export function ExecucaoHeader({ m, open, onToggle }: { m: Message; open: boolean; onToggle: () => void }): ReactElement {
  const e = m.execucao!
  const Icon = e.estado === 'rodando' ? Loader : e.estado === 'novidade' ? BellRing : e.estado === 'erro' ? CircleAlert : null
  const label = e.estado === 'rodando' ? 'rodando…' : e.estado === 'novidade' ? 'novidade' : e.estado === 'erro' ? 'deu erro' : 'sem novidade'
  return (
    <button className={`execucao execucao-${e.estado}`} onClick={onToggle} aria-expanded={open}>
      {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
      <span className="execucao-title">{m.text}</span>
      <span className="execucao-estado">
        {Icon && <Icon size={12} className={e.estado === 'rodando' ? 'spin' : undefined} />}
        {label}
      </span>
      {e.resumo && !open && <span className="execucao-resumo">{e.resumo}</span>}
    </button>
  )
}

/**
 * Agrupa as mensagens por execução: cada aviso de execução abre um grupo, que vai até a
 * próxima execução ou até o Paulo escrever.
 */
export function groupRuns(messages: Message[]): { head?: Message; items: Message[] }[] {
  const groups: { head?: Message; items: Message[] }[] = []
  let cur: { head?: Message; items: Message[] } = { items: [] }
  groups.push(cur)
  for (const m of messages) {
    if (m.execucao) {
      cur = { head: m, items: [] }
      groups.push(cur)
    } else if (m.role === 'paulo' && cur.head) {
      cur = { items: [m] }
      groups.push(cur)
    } else cur.items.push(m)
  }
  return groups.filter((g) => g.head || g.items.length)
}
