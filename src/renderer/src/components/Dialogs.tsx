import { useEffect, useState, type FormEvent, type ReactElement, type ReactNode } from 'react'
import { Archive, ArrowDown, ArrowUp, BookText, CircleAlert, Folder, FolderPlus, GitMerge, Plus, X } from 'lucide-react'
import {
  useClient,
  type AccountUsage,
  type AllowRule,
  type CloseChoice,
  type Conversation,
  type EtapaFluxo,
  type ModelOption,
  type PermissionMode,
  type Profile,
  type Project,
  type ProjectSettings,
  type UsageLimit
} from '@/api'

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }): ReactElement {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title}>
        <header className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Fechar">
            <X size={15} />
          </button>
        </header>
        {children}
      </div>
    </div>
  )
}

export function NewProjectDialog({
  profileName,
  onClose,
  onCreate
}: {
  profileName: string
  onClose: () => void
  onCreate: (name: string) => Promise<void>
}): ReactElement {
  const [name, setName] = useState('')
  const [error, setError] = useState<string>()
  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    if (!name.trim()) return
    try {
      await onCreate(name.trim())
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }
  return (
    <Modal title={`Novo projeto em ${profileName}`} onClose={onClose}>
      <form onSubmit={submit} className="modal-body">
        <label className="field">
          <span className="field-label">Nome da frente de trabalho</span>
          <input
            autoFocus
            className="input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Ex.: Atualizar login Salesforce"
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <footer className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
            Criar projeto
          </button>
        </footer>
      </form>
    </Modal>
  )
}

const MODES: { id: PermissionMode; label: string; desc: string }[] = [
  {
    id: 'so-arriscado',
    label: 'Perguntar só o arriscado',
    desc: 'Roda direto leitura, buscas, git de leitura, testes, lint, build e edições na pasta do projeto. Pergunta antes de push, commit, apagar arquivos, instalar pacotes, deploy, nuvem, banco e qualquer coisa fora da pasta. (padrão)'
  },
  { id: 'perguntar', label: 'Perguntar tudo', desc: 'Pede sua permissão antes de editar arquivos e rodar qualquer comando.' },
  { id: 'aceitar-edicoes', label: 'Aceitar edições', desc: 'Edita sem perguntar; pergunta antes de rodar qualquer comando.' },
  { id: 'liberar-tudo', label: 'Liberar tudo', desc: 'Não pergunta nada. Use só em pastas de confiança.' }
]

export function ProjectSettingsDialog({
  project,
  profileId,
  profileName,
  profileRoots,
  onClose,
  onSave
}: {
  project: Project
  profileId: Profile['id']
  profileName: string
  profileRoots: string[]
  onClose: () => void
  onSave: (s: ProjectSettings) => Promise<void>
}): ReactElement {
  const [name, setName] = useState(project.name)
  const [pastas, setPastas] = useState<string[]>(project.pastas)
  const [mode, setMode] = useState<PermissionMode>(project.permissionMode ?? 'so-arriscado')
  const [rules, setRules] = useState<AllowRule[]>(project.alwaysAllow ?? [])
  const [limit, setLimit] = useState<LimitDraft>({
    cincoHoras: project.limite?.cincoHoras !== undefined ? String(project.limite.cincoHoras) : '',
    semana: project.limite?.semana !== undefined ? String(project.limite.semana) : ''
  })
  const [error, setError] = useState<string>()
  const [etapas, setEtapas] = useState<EtapaFluxo[]>(project.etapas ?? [])
  const [baseBranch, setBaseBranch] = useState(project.baseBranch ?? '')

  const submit = async (e: FormEvent): Promise<void> => {
    e.preventDefault()
    try {
      const limite = draftToLimit(limit)
      const common = { permissionMode: mode, alwaysAllow: rules, limite }
      if (etapas.some((x) => !x.nome.trim())) throw new Error('Toda etapa precisa de um nome.')
      if (!etapas.length) throw new Error('O projeto precisa de pelo menos uma etapa.')
      await onSave(project.fixed ? common : { name, pastas, ...common, etapas, baseBranch: baseBranch.trim() })
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
  }

  return (
    <Modal title={`Configurações · ${project.name}`} onClose={onClose}>
      <form onSubmit={submit} className="modal-body">
        {!project.fixed && (
          <>
            <label className="field">
              <span className="field-label">Nome</span>
              <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <div className="field">
              <span className="field-label">Pastas</span>
              {pastas.length === 0 ? (
                <p className="field-help">
                  Nenhuma ainda. As pastas são descobertas pela conversa, só dentro de {profileRoots.join(' e ')}.
                </p>
              ) : (
                <ul className="folder-list">
                  {pastas.map((p) => (
                    <li key={p} className="folder-item">
                      <Folder size={14} />
                      <span className="mono folder-path">{p}</span>
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label={`Tirar ${p}`}
                        title="Tirar do projeto (a pasta continua no disco)"
                        onClick={() => setPastas((list) => list.filter((x) => x !== p))}
                      >
                        <X size={13} />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div>
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    const chosen = await window.paulooza?.chooseFolder(profileRoots[0])
                    if (chosen && !pastas.includes(chosen)) setPastas((list) => [...list, chosen])
                  }}
                >
                  <FolderPlus size={14} /> Adicionar pasta…
                </button>
              </div>
              <span className="field-help">Vale para conversas novas; as que já começaram continuam onde estão.</span>
            </div>
          </>
        )}
        <fieldset className="field">
          <legend className="field-label">Permissões do Claude</legend>
          <div className="radio-list">
            {MODES.map((m) => (
              <label key={m.id} className={`radio ${mode === m.id ? 'checked' : ''}`}>
                <input type="radio" name="mode" checked={mode === m.id} onChange={() => setMode(m.id)} />
                <span>
                  <span className="radio-label">{m.label}</span>
                  <span className="radio-desc">{m.desc}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        {mode !== 'liberar-tudo' && (
          <div className="field">
            <span className="field-label">Permitido sempre neste projeto</span>
            {rules.length === 0 ? (
              <p className="field-help">
                Nada ainda. O "Permitir sempre" de um pedido fica guardado aqui e vale nas próximas conversas. Num comando, libera o
                mesmo tipo de comando (ex.: npm run build …), não só aquele.
              </p>
            ) : (
              <ul className="folder-list">
                {rules.map((r) => (
                  <li key={`${r.tool}|${r.content ?? ''}`} className="folder-item">
                    <span className="mono folder-path">
                      {r.tool === 'Bash' && r.content ? r.content.replace(/:\*$/, ' …') : r.tool}
                    </span>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Tirar regra"
                      title="Voltar a perguntar"
                      onClick={() => setRules((list) => list.filter((x) => x !== r))}
                    >
                      <X size={13} />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
        {!project.fixed && (
          <EtapasSection profileId={profileId} etapas={etapas} onChange={setEtapas} baseBranch={baseBranch} onBaseBranch={setBaseBranch} />
        )}
        <LimitSection profileId={profileId} profileName={profileName} draft={limit} onChange={setLimit} />
        {!project.fixed && <MemorySection projectId={project.id} />}
        {error && <p className="form-error">{error}</p>}
        <footer className="modal-foot">
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" className="btn btn-primary">
            Salvar
          </button>
        </footer>
      </form>
    </Modal>
  )
}

/**
 * Etapas do fluxo pelo Painel (SPEC 17b, 2a): lista em ordem; cada uma com agente, modelo e
 * instrução curta. Arrastar um card para Fazendo abre o worker da etapa dele.
 */
function EtapasSection({
  profileId,
  etapas,
  onChange,
  baseBranch,
  onBaseBranch
}: {
  profileId: Profile['id']
  etapas: EtapaFluxo[]
  onChange: (e: EtapaFluxo[]) => void
  baseBranch: string
  onBaseBranch: (b: string) => void
}): ReactElement {
  const client = useClient()
  const [agentes, setAgentes] = useState<string[]>([])
  const [modelos, setModelos] = useState<ModelOption[]>([])
  useEffect(() => {
    client
      .getClaudeConfig(profileId)
      .then((c) => setAgentes(c.agentes.map((a) => a.name)))
      .catch(() => {})
    client
      .listModels(profileId)
      .then(setModelos)
      .catch(() => {})
  }, [client, profileId])
  const set = (i: number, patch: Partial<EtapaFluxo>): void => onChange(etapas.map((e, j) => (j === i ? { ...e, ...patch } : e)))
  const mover = (i: number, d: -1 | 1): void => {
    const l = [...etapas]
    ;[l[i], l[i + d]] = [l[i + d], l[i]]
    onChange(l)
  }
  // O valor salvo aparece mesmo se não estiver na lista (ex.: "sonnet" antes de a lista chegar).
  const opcoesModelo = (atual?: string): ModelOption[] =>
    atual && !modelos.some((m) => m.value === atual) ? [...modelos, { value: atual, nome: atual, descricao: '', id: atual, outro: false }] : modelos
  return (
    <div className="field">
      <span className="field-label">Etapas do Painel</span>
      <p className="field-help">
        Cada card está numa etapa. Arrastar o card para Fazendo abre um worker com o agente, o modelo e a instrução da etapa; aprovar
        (Validação → Pronto) passa o card para a etapa seguinte.
      </p>
      <ol className="etapas-list">
        {etapas.map((e, i) => (
          <li key={e.id ?? `nova-${i}`} className="etapa-item">
            <span className="etapa-n">{i + 1}</span>
            <div className="etapa-campos">
              <input className="input" aria-label="Nome da etapa" placeholder="Nome" value={e.nome} maxLength={40} onChange={(x) => set(i, { nome: x.target.value })} />
              <select className="input" aria-label="Agente da etapa" value={e.agente ?? ''} onChange={(x) => set(i, { agente: x.target.value || undefined })}>
                <option value="">Claude</option>
                {[...new Set([...agentes, ...(e.agente ? [e.agente] : [])])].map((a) => (
                  <option key={a} value={a}>
                    {a}
                  </option>
                ))}
              </select>
              <select className="input" aria-label="Modelo da etapa" value={e.modelo ?? ''} onChange={(x) => set(i, { modelo: x.target.value || undefined })}>
                {opcoesModelo(e.modelo).map((m) => (
                  <option key={m.value || 'padrao'} value={m.value}>
                    {m.nome}
                  </option>
                ))}
                {!modelos.length && !e.modelo && <option value="">Padrão da conta</option>}
              </select>
              <input
                className="input etapa-instrucao"
                aria-label="Instrução da etapa"
                placeholder="Instrução curta para o worker"
                value={e.instrucao ?? ''}
                maxLength={1000}
                onChange={(x) => set(i, { instrucao: x.target.value || undefined })}
              />
            </div>
            <div className="etapa-acoes">
              <button type="button" className="icon-btn" aria-label="Subir" title="Subir" disabled={i === 0} onClick={() => mover(i, -1)}>
                <ArrowUp size={13} />
              </button>
              <button type="button" className="icon-btn" aria-label="Descer" title="Descer" disabled={i === etapas.length - 1} onClick={() => mover(i, 1)}>
                <ArrowDown size={13} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Tirar a etapa ${e.nome}`}
                title="Tirar a etapa"
                disabled={etapas.length === 1}
                onClick={() => onChange(etapas.filter((_, j) => j !== i))}
              >
                <X size={13} />
              </button>
            </div>
          </li>
        ))}
      </ol>
      <div>
        <button type="button" className="btn" disabled={etapas.length >= 8} onClick={() => onChange([...etapas, { nome: '', modelo: 'sonnet' }])}>
          <Plus size={14} /> Adicionar etapa
        </button>
      </div>
      <label className="field">
        <span className="field-label">Branch base</span>
        <input className="input mono" placeholder="main" value={baseBranch} maxLength={100} onChange={(x) => onBaseBranch(x.target.value)} />
        <span className="field-help">
          Ao aprovar o card ou fechar o worker, o trabalho é juntado aqui (merge local, sem push). Cada card pode trocar.
        </span>
      </label>
    </div>
  )
}

interface LimitDraft {
  cincoHoras: string
  semana: string
}

function draftToLimit(d: LimitDraft): UsageLimit | null {
  const out: UsageLimit = {}
  for (const key of ['cincoHoras', 'semana'] as const) {
    const raw = d[key].trim()
    if (!raw) continue
    const n = Math.round(Number(raw))
    if (!Number.isFinite(n) || n < 1 || n > 100) throw new Error('O limite precisa ser um número de 1 a 100.')
    out[key] = n
  }
  return out.cincoHoras !== undefined || out.semana !== undefined ? out : null
}

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb']

/** "hoje às 12h30", "amanhã às 10h59", "seg às 13h". */
function renovaLabel(ts?: number): string {
  if (!ts) return ''
  const d = new Date(ts)
  const hour = `${d.getHours()}h${d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : ''}`
  const day = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const days = Math.round((day(d) - day(new Date())) / 86400000)
  if (days <= 0) return `renova hoje às ${hour}`
  if (days === 1) return `renova amanhã às ${hour}`
  if (days < 7) return `renova ${WEEKDAYS[d.getDay()]} às ${hour}`
  return `renova ${d.toLocaleDateString('pt-BR')} às ${hour}`
}

/** Limite de uso do projeto (SPEC seção 8): até quanto da conta o projeto pode usar. */
function LimitSection({
  profileId,
  profileName,
  draft,
  onChange
}: {
  profileId: Profile['id']
  profileName: string
  draft: LimitDraft
  onChange: (d: LimitDraft) => void
}): ReactElement {
  const client = useClient()
  const [usage, setUsage] = useState<AccountUsage>()
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    client
      .getUsage(profileId)
      .then((u) => alive && setUsage(u))
      .catch(() => alive && setUsage({ disponivel: false, lidoEm: Date.now() }))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [client, profileId])

  const rows: { key: keyof LimitDraft; label: string; short: string }[] = [
    { key: 'semana', label: 'da semana', short: 'Semana' },
    { key: 'cincoHoras', label: 'da janela de 5h', short: 'Janela de 5h' }
  ]
  return (
    <fieldset className="field">
      <legend className="field-label">Limite de uso</legend>
      <p className="field-help">
        Sem limite, este projeto usa tudo. Com limite, as conversas dele pausam quando a conta {profileName} chegar à
        porcentagem e voltam sozinhas quando a janela renovar. Serve para guardar cota para os projetos importantes.
      </p>
      {rows.map((r) => (
        <label key={r.key} className="limit-row">
          <span>Pausar quando a conta chegar a</span>
          <input
            className="input"
            type="number"
            min={1}
            max={100}
            inputMode="numeric"
            placeholder="—"
            value={draft[r.key]}
            onChange={(e) => onChange({ ...draft, [r.key]: e.target.value })}
            aria-label={`Limite ${r.label} (%)`}
          />
          <span>% {r.label}</span>
        </label>
      ))}
      <div className="usage-now" aria-live="polite">
        {loading ? (
          <span className="field-help">Lendo o uso da conta…</span>
        ) : !usage?.disponivel ? (
          <span className="field-help">
            Não consegui ler o uso desta conta agora{usage?.erro ? '' : ' (conta sem limite de plano?)'}. Sem essa
            leitura, o limite não pausa nada.
          </span>
        ) : (
          rows.map((r) => {
            const w = usage[r.key]
            if (!w) return null
            const max = Number(draft[r.key])
            return (
              <div key={r.key} className="usage-line">
                <span>{r.short}</span>
                <span className="usage-meter" title={`${Math.round(w.pct)}% usado`}>
                  <span style={{ width: `${Math.min(100, Math.max(0, w.pct))}%` }} />
                  {draft[r.key].trim() && max >= 1 && max <= 100 && <i style={{ left: `calc(${max}% - 1px)` }} />}
                </span>
                <span>
                  {Math.round(w.pct)}% · {renovaLabel(w.renovaEm)}
                </span>
              </div>
            )
          })
        )}
      </div>
    </fieldset>
  )
}

/** Memória do projeto (memoria.md na pasta do app), só para ler. */
function MemorySection({ projectId }: { projectId: string }): ReactElement {
  const client = useClient()
  const [memory, setMemory] = useState<{ texto: string; caminho: string }>()
  useEffect(() => {
    let alive = true
    client
      .getMemory(projectId)
      .then((m) => alive && setMemory(m))
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [client, projectId])
  return (
    <div className="field">
      <span className="field-label">Memória do projeto</span>
      {!memory?.texto.trim() ? (
        <p className="field-help">
          Vazia. Cada "Pronto, acabamos" acrescenta o que foi feito, as decisões e os pendentes; toda conversa nova do
          projeto começa lendo.
        </p>
      ) : (
        <>
          <pre className="memory-box">{memory.texto.trim()}</pre>
          <span className="field-help mono" title={memory.caminho}>
            {memory.caminho}
          </span>
        </>
      )}
    </div>
  )
}

/**
 * "Pronto, acabamos" (SPEC seção 6): confere a segurança, escreve a memória, apaga a cópia
 * isolada e arquiva. Se a cópia tiver trabalho que se perderia, mostra e deixa o Paulo escolher.
 */
export function CloseConversationDialog({
  conversation,
  projectFixed,
  onClose
}: {
  conversation: Conversation
  projectFixed: boolean
  onClose: () => void
}): ReactElement {
  const client = useClient()
  const [risks, setRisks] = useState<string[]>()
  const [working, setWorking] = useState(false)
  const [error, setError] = useState<string>()
  const copias = conversation.copias ?? []
  // Worker de card do Painel: sem memória; o trabalho é juntado na branch base (SPEC 17b, 2a).
  const doCard = !!conversation.cardId

  const run = async (choice?: CloseChoice): Promise<void> => {
    setWorking(true)
    setError(undefined)
    try {
      const r = await client.closeConversation(conversation.id, choice)
      if ('riscos' in r) {
        setRisks(r.riscos)
        setWorking(false)
      } else onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setWorking(false)
    }
  }

  return (
    <Modal title={doCard ? 'Fechar o worker do card?' : 'Pronto, acabamos?'} onClose={() => !working && onClose()}>
      <div className="modal-body">
        {!risks && doCard ? (
          <ol className="close-steps">
            <li>
              <GitMerge size={14} />
              <span>Junta o trabalho da branch do worker na branch base do card (merge local, sem push). Se der conflito, não junta: o card volta para Validação e o worker é avisado.</span>
            </li>
            <li>
              <BookText size={14} />
              <span>Não escreve memória: o resumo do card é a memória deste trabalho.</span>
            </li>
            <li>
              <Archive size={14} />
              <span>Apaga a cópia isolada e arquiva o worker. O card continua no Painel.</span>
            </li>
          </ol>
        ) : !risks ? (
          <ol className="close-steps">
            {!projectFixed && (
              <li>
                <BookText size={14} />
                <span>O Claude resume o que foi feito, as decisões e os pendentes na memória do projeto.</span>
              </li>
            )}
            {copias.length > 0 && (
              <li>
                <Folder size={14} />
                <span>
                  Apaga a cópia isolada ({copias.map((c) => c.pasta).join(', ')}) e a branch local, se já foi enviada.
                </span>
              </li>
            )}
            <li>
              <Archive size={14} />
              <span>Arquiva a conversa (fica em "Arquivadas", só para ler). A pasta fica livre para outras conversas.</span>
            </li>
          </ol>
        ) : (
          <div className="close-risks">
            <p>
              <CircleAlert size={15} /> {doCard ? 'Não deu para juntar o trabalho:' : 'A cópia isolada tem trabalho que se perderia:'}
            </p>
            <ul>
              {risks.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
            <p className="field-help">
              Commits não enviados continuam na branch, no repositório original. Mudanças não commitadas se perdem ao apagar.
            </p>
          </div>
        )}
        {working && (
          <p className="field-help close-working">{projectFixed ? 'Encerrando…' : doCard ? 'Juntando o trabalho…' : 'Escrevendo a memória… (alguns segundos)'}</p>
        )}
        {error && <p className="form-error">{error}</p>}
        <footer className="modal-foot">
          <button type="button" className="btn" disabled={working} onClick={onClose}>
            {risks ? 'Voltar e resolver' : 'Cancelar'}
          </button>
          {risks ? (
            <>
              <button type="button" className="btn" disabled={working} onClick={() => run('manter')}>
                Encerrar e manter a cópia
              </button>
              <button type="button" className="btn btn-danger" disabled={working} onClick={() => run('apagar')}>
                Apagar mesmo assim
              </button>
            </>
          ) : (
            <button type="button" className="btn btn-primary" disabled={working} onClick={() => run()}>
              Encerrar
            </button>
          )}
        </footer>
      </div>
    </Modal>
  )
}
