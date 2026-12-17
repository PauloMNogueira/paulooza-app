// Tela "Claude" de cada perfil (SPEC seção 17, etapa 11): skills, agentes, MCPs e o CLAUDE.md da
// conta, mostrando de onde vem cada item (Perfil, Projeto, Plugin, Paulooza). Importar do Claude
// Code deste Mac, adicionar (Criar com o Claude, formulário, repositório ou plugin), excluir para a
// lixeira e, no Trabalho, enviar skills para o repositório do time com o diff à vista.
import { useCallback, useEffect, useMemo, useState, type ReactElement } from 'react'
import {
  Bot,
  Check,
  ChevronDown,
  CircleAlert,
  Download,
  Eye,
  FileText,
  FolderGit2,
  GitBranch,
  Plug,
  Power,
  PowerOff,
  RotateCcw,
  Server,
  SquareSlash,
  Trash2,
  WandSparkles
} from 'lucide-react'
import {
  useClient,
  type ClaudeConfig,
  type ClaudeDestino,
  type ClaudeItem,
  type ClaudePlugin,
  type ImportResult,
  type MacItem,
  type NewClaudeItem,
  type Profile,
  type RepoScan,
  type TimeDraft,
  type TrashEntry
} from '@/api'
import type { Variant } from '@/identity'
import { TopBar } from './Views'
import { Modal } from './Dialogs'

type Tab = 'skills' | 'agentes' | 'mcps' | 'instrucoes'
type Filtro = 'todas' | 'perfil' | 'projeto' | 'plugin'
type Dialog =
  | { kind: 'importar' }
  | { kind: 'form'; tipo: NewClaudeItem['kind'] }
  | { kind: 'claude'; tipo: 'skill' | 'agente' | 'comando' }
  | { kind: 'repo' }
  | { kind: 'lixeira' }
  | { kind: 'plugins' }
  | { kind: 'time'; draft: TimeDraft }
  | { kind: 'ver'; item: ClaudeItem }
  | null

const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e))

const ORIGEM_CLASS: Record<ClaudeItem['origem'], string> = { perfil: 'o-perfil', projeto: 'o-projeto', plugin: 'o-plugin', app: 'o-app' }

export function ClaudeView({
  profile,
  onOpenConversation,
  terminalOpen,
  onToggleTerminal
}: {
  profile: Profile
  variant: Variant
  onOpenConversation: (id: string) => void
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  const client = useClient()
  const [config, setConfig] = useState<ClaudeConfig>()
  const [error, setError] = useState<string>()
  const [tab, setTab] = useState<Tab>('skills')
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [flash, setFlash] = useState<string>()

  const load = useCallback(async () => {
    try {
      setConfig(await client.getClaudeConfig(profile.id))
      setError(undefined)
    } catch (e) {
      setError(errMsg(e))
    }
  }, [client, profile.id])

  useEffect(() => {
    setConfig(undefined)
    void load()
  }, [load])

  useEffect(
    () =>
      client.subscribe((ev) => {
        if (ev.type === 'claude.changed' && ev.profileId === profile.id) void load()
      }),
    [client, profile.id, load]
  )

  // Hook das capturas (modo de screenshots): abrir aba, filtro ou janela.
  useEffect(() => {
    ;(window as unknown as { __claudeView?: unknown }).__claudeView = {
      tab: setTab,
      filtro: setFiltro,
      open: (d: Dialog) => setDialog(d)
    }
  }, [])

  const say = (text: string): void => {
    setFlash(text)
    setTimeout(() => setFlash(undefined), 4000)
  }

  const items = useMemo(() => {
    if (!config) return []
    const list = tab === 'skills' ? config.skills : tab === 'agentes' ? config.agentes : tab === 'mcps' ? config.mcps : []
    return filtro === 'todas' ? list : list.filter((i) => i.origem === filtro)
  }, [config, tab, filtro])

  const ro = !!config?.somenteLeitura
  const pluginById = useMemo(() => new Map((config?.plugins ?? []).map((p) => [p.id, p])), [config])

  const remove = async (item: ClaudeItem): Promise<void> => {
    try {
      await client.deleteClaudeItem(profile.id, item.id)
      say(`${item.name} foi para a lixeira (restaura por 30 dias).`)
    } catch (e) {
      say(errMsg(e))
    }
  }

  const counts = config
    ? { skills: config.skills.length, agentes: config.agentes.length, mcps: config.mcps.length }
    : { skills: 0, agentes: 0, mcps: 0 }

  return (
    <main className="center">
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <div className="title-block">
          <span className="conv-title">Claude</span>
          <span className="conv-sub">{profile.name}</span>
        </div>
      </TopBar>
      <div className="painel">
        <div className="painel-inner claude-inner">
          <header className="claude-head">
            <div>
              <h1 className="display-title">Claude</h1>
              <p className="section-help claude-sub">Skills, agentes, MCPs e instruções que as conversas de {profile.name} enxergam.</p>
              {config && (
                <p className="claude-path mono" title={config.pasta}>
                  {config.pasta}
                </p>
              )}
            </div>
          </header>

          <div className="claude-actions">
            <button className="btn btn-primary" disabled={ro} onClick={() => setDialog({ kind: 'claude', tipo: tab === 'agentes' ? 'agente' : 'skill' })}>
              <WandSparkles size={14} /> Criar com o Claude
            </button>
            <div className="claude-add">
              <button className="btn" disabled={ro} onClick={() => setAddOpen((o) => !o)} aria-expanded={addOpen}>
                Adicionar <ChevronDown size={13} />
              </button>
              {addOpen && (
                <div className="menu claude-add-menu" onMouseLeave={() => setAddOpen(false)}>
                  {(
                    [
                      ['skill', 'Skill pelo formulário'],
                      ['agente', 'Agente pelo formulário'],
                      ['comando', 'Comando pelo formulário'],
                      ['mcp', 'MCP pelo formulário']
                    ] as const
                  ).map(([tipo, label]) => (
                    <button
                      key={tipo}
                      className="menu-item"
                      onClick={() => {
                        setAddOpen(false)
                        setDialog({ kind: 'form', tipo })
                      }}
                    >
                      <FileText size={14} />
                      <span className="menu-label">{label}</span>
                    </button>
                  ))}
                  <button
                    className="menu-item"
                    onClick={() => {
                      setAddOpen(false)
                      setDialog({ kind: 'repo' })
                    }}
                  >
                    <FolderGit2 size={14} />
                    <span className="menu-label">De um repositório git ou plugin</span>
                  </button>
                </div>
              )}
            </div>
            <button className="btn" disabled={ro} onClick={() => setDialog({ kind: 'importar' })}>
              <Download size={14} /> Importar do Claude Code deste Mac
            </button>
            <span className="claude-actions-gap" />
            <button className="btn" onClick={() => setDialog({ kind: 'plugins' })} title="Plugins do perfil">
              <Plug size={14} /> Plugins{config ? ` (${config.plugins.length})` : ''}
            </button>
            <button className="btn" onClick={() => setDialog({ kind: 'lixeira' })} title="Excluídos nos últimos 30 dias">
              <Trash2 size={14} /> Lixeira{config?.lixeira ? ` (${config.lixeira})` : ''}
            </button>
          </div>

          {config?.somenteLeitura && (
            <p className="claude-note">
              <CircleAlert size={14} /> {config.somenteLeitura}
            </p>
          )}
          {config?.aviso && (
            <p className="claude-note">
              <CircleAlert size={14} /> {config.aviso}
            </p>
          )}
          {config?.time?.pendente && (
            <div className="claude-time-banner">
              <GitBranch size={15} />
              <span>
                Envio para o time preparado ({config.time.pendente.arquivos.length} arquivos em {config.time.repositorio}), esperando a sua
                confirmação.
              </span>
              <button className="btn btn-small" onClick={() => setDialog({ kind: 'time', draft: config.time!.pendente! })}>
                Ver diff e enviar
              </button>
            </div>
          )}
          {flash && <p className="claude-flash">{flash}</p>}
          {error && <p className="form-error">{error}</p>}

          <nav className="claude-tabs" role="tablist">
            {(
              [
                ['skills', `Skills`, counts.skills],
                ['agentes', 'Agentes', counts.agentes],
                ['mcps', 'MCPs', counts.mcps],
                ['instrucoes', 'Instruções gerais', undefined]
              ] as const
            ).map(([id, label, n]) => (
              <button key={id} role="tab" aria-selected={tab === id} className={`claude-tab ${tab === id ? 'on' : ''}`} onClick={() => setTab(id)}>
                {label}
                {n !== undefined && <span className="claude-tab-n">{n}</span>}
              </button>
            ))}
          </nav>

          {tab === 'instrucoes' ? (
            config && <Instructions profile={profile} config={config} onSaved={() => say('CLAUDE.md salvo. Vale para conversas novas.')} />
          ) : (
            <>
              <div className="jira-filters claude-filters">
                {(
                  [
                    ['todas', 'Todas'],
                    ['perfil', 'Perfil'],
                    ['projeto', 'Projeto'],
                    ['plugin', 'Plugin']
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} className={`chip chip-btn ${filtro === id ? 'on' : ''}`} onClick={() => setFiltro(id)}>
                    {label}
                  </button>
                ))}
              </div>
              {!config ? (
                <p className="muted">Lendo…</p>
              ) : items.length === 0 ? (
                <div className="claude-empty">
                  <p>
                    {tab === 'skills' ? 'Nenhuma skill' : tab === 'agentes' ? 'Nenhum agente' : 'Nenhum MCP'}
                    {filtro !== 'todas' ? ' com essa origem' : ' ainda'}.
                  </p>
                  {!ro && filtro === 'todas' && (
                    <p className="muted">Traga do Claude Code deste Mac ou crie com o Claude.</p>
                  )}
                </div>
              ) : (
                <ul className="claude-list">
                  {items.map((item) => (
                    <ItemRow
                      key={item.id}
                      item={item}
                      plugin={item.plugin ? pluginById.get(item.plugin) : undefined}
                      readOnly={ro}
                      onView={() => setDialog({ kind: 'ver', item })}
                      onDelete={() => void remove(item)}
                      onPlugin={() => setDialog({ kind: 'plugins' })}
                    />
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      </div>

      {dialog?.kind === 'importar' && <ImportDialog profile={profile} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'form' && config && (
        <FormDialog
          profile={profile}
          config={config}
          tipo={dialog.tipo}
          onClose={() => setDialog(null)}
          onDone={(r, nome) => {
            if (r.time) setDialog({ kind: 'time', draft: r.time })
            else {
              setDialog(null)
              say(`${nome} adicionado. Vale para conversas novas.`)
            }
          }}
        />
      )}
      {dialog?.kind === 'claude' && config && (
        <CreateWithClaudeDialog
          profile={profile}
          config={config}
          tipo={dialog.tipo}
          onClose={() => setDialog(null)}
          onStarted={(id) => {
            setDialog(null)
            onOpenConversation(id)
          }}
        />
      )}
      {dialog?.kind === 'repo' && config && (
        <RepoDialog
          profile={profile}
          config={config}
          onClose={() => setDialog(null)}
          onTime={(draft) => setDialog({ kind: 'time', draft })}
        />
      )}
      {dialog?.kind === 'lixeira' && <TrashDialog profile={profile} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'plugins' && config && <PluginsDialog profile={profile} plugins={config.plugins} readOnly={ro} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'time' && config?.time && (
        <TimeDialog profile={profile} repositorio={config.time.repositorio} draft={dialog.draft} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'ver' && <ViewItemDialog profile={profile} item={dialog.item} onClose={() => setDialog(null)} />}
    </main>
  )
}

function KindIcon({ kind }: { kind: ClaudeItem['kind'] }): ReactElement {
  if (kind === 'agente') return <Bot size={15} />
  if (kind === 'mcp') return <Server size={15} />
  if (kind === 'comando') return <SquareSlash size={15} />
  return <FileText size={15} />
}

function ItemRow({
  item,
  plugin,
  readOnly,
  onView,
  onDelete,
  onPlugin
}: {
  item: ClaudeItem
  plugin?: ClaudePlugin
  readOnly: boolean
  onView: () => void
  onDelete: () => void
  onPlugin: () => void
}): ReactElement {
  const off = plugin && !plugin.enabled
  return (
    <li className={`claude-item ${off ? 'is-off' : ''}`}>
      <span className="claude-item-icon" aria-hidden="true">
        <KindIcon kind={item.kind} />
      </span>
      <div className="claude-item-main">
        <div className="claude-item-top">
          <span className="claude-item-name">{item.kind === 'comando' ? `/${item.name}` : item.name}</span>
          <span className={`claude-origem ${ORIGEM_CLASS[item.origem]}`} title={item.caminho}>
            {item.origemLabel}
            {off ? ' · desativado' : ''}
          </span>
          {item.modelo && <span className="claude-meta">{item.modelo}</span>}
        </div>
        {(item.description || item.detalhe) && <p className="claude-item-desc">{item.description || item.detalhe}</p>}
        {item.description && item.detalhe && <p className="claude-item-detail mono">{item.detalhe}</p>}
      </div>
      <div className="claude-item-actions">
        {item.origem !== 'app' && (
          <button className="icon-btn" title="Ver o conteúdo" aria-label={`Ver ${item.name}`} onClick={onView}>
            <Eye size={14} />
          </button>
        )}
        {item.origem === 'plugin' ? (
          <button className="btn btn-small" onClick={onPlugin} title="Itens de plugin: desative ou desinstale o plugin inteiro">
            <Plug size={13} /> Plugin
          </button>
        ) : (
          item.origem !== 'app' &&
          !readOnly && (
            <button className="icon-btn" title="Excluir (vai para a lixeira por 30 dias)" aria-label={`Excluir ${item.name}`} onClick={onDelete}>
              <Trash2 size={14} />
            </button>
          )
        )}
      </div>
    </li>
  )
}

function Instructions({ profile, config, onSaved }: { profile: Profile; config: ClaudeConfig; onSaved: () => void }): ReactElement {
  const client = useClient()
  const [texto, setTexto] = useState(config.instrucoes.texto)
  const [error, setError] = useState<string>()
  const [saving, setSaving] = useState(false)
  useEffect(() => setTexto(config.instrucoes.texto), [config.instrucoes.texto])
  const dirty = texto !== config.instrucoes.texto
  return (
    <section className="claude-instr">
      <p className="section-help">
        O <span className="mono">CLAUDE.md</span> da conta do perfil ({config.instrucoes.caminho}). O Claude Code lê em toda conversa de{' '}
        {profile.name}, em qualquer pasta. As instruções do app (na tela do perfil) continuam somadas a ele.
      </p>
      <textarea
        className="input textarea claude-instr-text mono"
        rows={16}
        value={texto}
        readOnly={!!config.somenteLeitura}
        placeholder="Ex.: Responda em português do Brasil. Nunca faça push sem eu pedir."
        onChange={(e) => setTexto(e.target.value)}
      />
      <footer className="profile-foot">
        {error && <p className="form-error">{error}</p>}
        <button
          className="btn btn-primary"
          disabled={!dirty || saving || !!config.somenteLeitura}
          onClick={async () => {
            setSaving(true)
            try {
              await client.saveClaudeInstructions(profile.id, texto)
              setError(undefined)
              onSaved()
            } catch (e) {
              setError(errMsg(e))
            } finally {
              setSaving(false)
            }
          }}
        >
          Salvar CLAUDE.md
        </button>
      </footer>
    </section>
  )
}

// ---------- destino (Perfil, Projeto, Time) ----------

function DestinoPicker({
  profile,
  config,
  value,
  onChange,
  timeOk
}: {
  profile: Profile
  config: ClaudeConfig
  value: ClaudeDestino
  onChange: (d: ClaudeDestino) => void
  /** O tipo de item pode ir para o time (só skills). */
  timeOk: boolean
}): ReactElement {
  const pasta = value.tipo === 'projeto' ? value.pasta : (config.pastasProjeto[0] ?? '')
  const opts: { tipo: ClaudeDestino['tipo']; label: string; desc: string; off?: boolean }[] = [
    { tipo: 'perfil', label: 'Perfil', desc: `Todas as conversas de ${profile.name}, em qualquer pasta.` },
    {
      tipo: 'projeto',
      label: 'Projeto',
      desc: config.pastasProjeto.length ? 'Só numa pasta de projeto (vai no .claude/ do repositório).' : 'Nenhum projeto com pasta ainda.',
      off: !config.pastasProjeto.length
    }
  ]
  if (config.time) opts.push({ tipo: 'time', label: 'Time', desc: `Repositório ${config.time.repositorio}: você vê o diff e confirma antes de enviar.`, off: !timeOk })
  return (
    <fieldset className="field">
      <legend className="field-label">Onde salvar</legend>
      <div className="radio-list">
        {opts.map((o) => (
          <label key={o.tipo} className={`radio ${value.tipo === o.tipo ? 'checked' : ''} ${o.off ? 'is-off' : ''}`}>
            <input
              type="radio"
              name="destino"
              disabled={o.off}
              checked={value.tipo === o.tipo}
              onChange={() => onChange(o.tipo === 'projeto' ? { tipo: 'projeto', pasta } : ({ tipo: o.tipo } as ClaudeDestino))}
            />
            <span>
              <span className="radio-label">{o.label}</span>
              <span className="radio-desc">{o.tipo === 'time' && !timeOk ? 'O repositório do time guarda só skills.' : o.desc}</span>
              {o.tipo === 'projeto' && value.tipo === 'projeto' && (
                <select className="input claude-select" value={value.pasta} onChange={(e) => onChange({ tipo: 'projeto', pasta: e.target.value })}>
                  {config.pastasProjeto.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              )}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// ---------- importar do Mac ----------

const MAC_GROUPS: { kind: MacItem['kind']; label: string }[] = [
  { kind: 'agente', label: 'Agentes' },
  { kind: 'skill', label: 'Skills' },
  { kind: 'comando', label: 'Comandos' },
  { kind: 'plugin', label: 'Plugins' },
  { kind: 'mcp', label: 'MCPs' },
  { kind: 'instrucoes', label: 'Instruções gerais' }
]
const ESTADO: Record<MacItem['estado'], string> = { novo: 'novo', igual: 'já tem igual', diferente: 'diferente: substitui', conta: 'vem pela conta' }

function ImportDialog({ profile, onClose }: { profile: Profile; onClose: () => void }): ReactElement {
  const client = useClient()
  const [items, setItems] = useState<MacItem[]>()
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportResult>()
  const [error, setError] = useState<string>()

  useEffect(() => {
    client
      .listMacItems(profile.id)
      .then((list) => {
        setItems(list)
        setSel(new Set(list.filter((i) => i.estado === 'novo' || i.estado === 'diferente').map((i) => i.id)))
      })
      .catch((e) => setError(errMsg(e)))
  }, [client, profile.id])

  const run = async (ids: string[] | 'tudo'): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      setResult(await client.importFromMac(profile.id, ids))
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }
  const pendentes = items?.filter((i) => i.estado === 'novo' || i.estado === 'diferente') ?? []
  const toggle = (id: string): void =>
    setSel((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  return (
    <Modal title={`Importar do Claude Code deste Mac para ${profile.name}`} onClose={onClose}>
      <div className="modal-body claude-modal-wide">
        {result ? (
          <>
            <p className="claude-ok">
              <Check size={15} /> {result.importados.length ? `Trouxe ${result.importados.length} ${result.importados.length === 1 ? 'item' : 'itens'} para ${profile.name}.` : 'Nada novo para trazer.'}
            </p>
            {result.importados.length > 0 && <p className="claude-imported">{result.importados.join(', ')}</p>}
            {result.avisos.length > 0 && (
              <ul className="claude-notes">
                {result.avisos.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            )}
            {result.erros.length > 0 && (
              <ul className="claude-notes is-error">
                {result.erros.map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            )}
            <p className="field-help">Conversas novas de {profile.name} já enxergam o que veio. O ~/.claude do Mac não foi alterado.</p>
            <footer className="modal-foot">
              <button className="btn btn-primary" onClick={onClose}>
                Pronto
              </button>
            </footer>
          </>
        ) : (
          <>
            <p className="field-help">
              Copia só configuração: skills, agentes, comandos, MCPs e plugins. Nunca o login, credenciais ou tokens (segredos de MCP ficam
              em branco para você preencher). O ~/.claude do Mac não muda. O que for substituído vai para a lixeira.
            </p>
            {!items && !error && <p className="muted">Lendo o ~/.claude…</p>}
            {items && (
              <div className="claude-mac-list">
                {MAC_GROUPS.map((g) => {
                  const list = items.filter((i) => i.kind === g.kind)
                  if (!list.length) return null
                  return (
                    <section key={g.kind} className="claude-mac-group">
                      <h3>
                        {g.label} <span className="muted">{list.length}</span>
                      </h3>
                      {list.map((i) => {
                        const can = i.estado === 'novo' || i.estado === 'diferente'
                        return (
                          <label key={i.id} className={`claude-mac-item ${can ? '' : 'is-done'}`}>
                            <input type="checkbox" disabled={!can || busy} checked={can && sel.has(i.id)} onChange={() => toggle(i.id)} />
                            <span className="claude-mac-text">
                              <span className="claude-mac-name">
                                {i.kind === 'comando' ? `/${i.name}` : i.name}
                                <span className={`claude-estado e-${i.estado}`}>{ESTADO[i.estado]}</span>
                              </span>
                              {i.description && <span className="claude-mac-desc">{i.description}</span>}
                              {i.aviso && can && <span className="claude-mac-aviso">{i.aviso}</span>}
                            </span>
                          </label>
                        )
                      })}
                    </section>
                  )
                })}
              </div>
            )}
            {error && <p className="form-error">{error}</p>}
            <footer className="modal-foot">
              {busy && <span className="muted claude-busy">Trazendo… (plugins passam pelo Claude Code)</span>}
              <button className="btn" onClick={onClose} disabled={busy}>
                Cancelar
              </button>
              <button className="btn" disabled={busy || !sel.size} onClick={() => void run([...sel])}>
                Trazer selecionados ({[...sel].filter((id) => pendentes.some((p) => p.id === id)).length})
              </button>
              <button className="btn btn-primary" disabled={busy || !pendentes.length} onClick={() => void run('tudo')}>
                Trazer tudo ({pendentes.length})
              </button>
            </footer>
          </>
        )}
      </div>
    </Modal>
  )
}

// ---------- adicionar: formulário ----------

const KIND_NAME: Record<NewClaudeItem['kind'], string> = { skill: 'skill', agente: 'agente', comando: 'comando', mcp: 'MCP' }

function FormDialog({
  profile,
  config,
  tipo: initial,
  onClose,
  onDone
}: {
  profile: Profile
  config: ClaudeConfig
  tipo: NewClaudeItem['kind']
  onClose: () => void
  onDone: (r: { time?: TimeDraft }, nome: string) => void
}): ReactElement {
  const client = useClient()
  const [tipo, setTipo] = useState(initial)
  const [nome, setNome] = useState('')
  const [descricao, setDescricao] = useState('')
  const [corpo, setCorpo] = useState('')
  const [ferramentas, setFerramentas] = useState('')
  const [modelo, setModelo] = useState('')
  const [mcpTipo, setMcpTipo] = useState<'http' | 'stdio'>('http')
  const [url, setUrl] = useState('')
  const [comando, setComando] = useState('')
  const [destino, setDestino] = useState<ClaudeDestino>({ tipo: 'perfil' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  const submit = async (): Promise<void> => {
    setBusy(true)
    setError(undefined)
    try {
      const parts = comando.trim().split(/\s+/).filter(Boolean)
      const r = await client.addClaudeItem(profile.id, {
        kind: tipo,
        nome,
        descricao,
        corpo,
        ferramentas: ferramentas.split(',').map((f) => f.trim()).filter(Boolean),
        modelo: modelo || undefined,
        mcp: tipo === 'mcp' ? { tipo: mcpTipo, url, comando: parts[0], args: parts.slice(1) } : undefined,
        destino
      })
      onDone(r, nome)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title={`Adicionar ${KIND_NAME[tipo]} em ${profile.name}`} onClose={onClose}>
      <div className="modal-body claude-modal-wide">
        <div className="jira-filters">
          {(['skill', 'agente', 'comando', 'mcp'] as const).map((k) => (
            <button
              key={k}
              className={`chip chip-btn ${tipo === k ? 'on' : ''}`}
              onClick={() => {
                setTipo(k)
                if (k !== 'skill' && destino.tipo === 'time') setDestino({ tipo: 'perfil' })
              }}
            >
              {k === 'mcp' ? 'MCP' : k[0].toUpperCase() + k.slice(1)}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="field-label">Nome</span>
          <input
            className="input"
            autoFocus
            value={nome}
            onChange={(e) => setNome(e.target.value)}
            placeholder={tipo === 'agente' ? 'Ex.: revisor' : tipo === 'mcp' ? 'Ex.: clima' : 'Ex.: resumo-do-dia'}
          />
        </label>
        {tipo !== 'mcp' ? (
          <>
            <label className="field">
              <span className="field-label">Quando usar</span>
              <input
                className="input"
                value={descricao}
                onChange={(e) => setDescricao(e.target.value)}
                placeholder="O Claude usa esta descrição para decidir quando chamar"
              />
            </label>
            <label className="field">
              <span className="field-label">{tipo === 'agente' ? 'Prompt do agente' : 'Instruções'}</span>
              <textarea className="input textarea" rows={7} value={corpo} onChange={(e) => setCorpo(e.target.value)} />
            </label>
            {tipo === 'agente' && (
              <div className="field-row">
                <label className="field">
                  <span className="field-label">Ferramentas (vazio = todas)</span>
                  <input className="input mono" value={ferramentas} onChange={(e) => setFerramentas(e.target.value)} placeholder="Read, Grep, Bash" />
                </label>
                <label className="field">
                  <span className="field-label">Modelo</span>
                  <select className="input" value={modelo} onChange={(e) => setModelo(e.target.value)}>
                    <option value="">O da conversa</option>
                    <option value="opus">Opus</option>
                    <option value="sonnet">Sonnet</option>
                    <option value="haiku">Haiku</option>
                  </select>
                </label>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="jira-filters">
              <button className={`chip chip-btn ${mcpTipo === 'http' ? 'on' : ''}`} onClick={() => setMcpTipo('http')}>
                Endereço (http)
              </button>
              <button className={`chip chip-btn ${mcpTipo === 'stdio' ? 'on' : ''}`} onClick={() => setMcpTipo('stdio')}>
                Comando (stdio)
              </button>
            </div>
            {mcpTipo === 'http' ? (
              <label className="field">
                <span className="field-label">Endereço</span>
                <input className="input mono" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://exemplo.com/mcp" />
              </label>
            ) : (
              <label className="field">
                <span className="field-label">Comando</span>
                <input className="input mono" value={comando} onChange={(e) => setComando(e.target.value)} placeholder="npx -y pacote-mcp" />
              </label>
            )}
            <p className="field-help">Se o MCP pedir login, entre numa conversa (/mcp). Token não vai no formulário.</p>
          </>
        )}
        <DestinoPicker profile={profile} config={config} value={destino} onChange={setDestino} timeOk={tipo === 'skill'} />
        {error && <p className="form-error">{error}</p>}
        <footer className="modal-foot">
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={busy || !nome.trim()} onClick={() => void submit()}>
            {destino.tipo === 'time' ? 'Preparar envio para o time' : 'Salvar'}
          </button>
        </footer>
      </div>
    </Modal>
  )
}

// ---------- adicionar: criar com o Claude ----------

function CreateWithClaudeDialog({
  profile,
  config,
  tipo: initial,
  onClose,
  onStarted
}: {
  profile: Profile
  config: ClaudeConfig
  tipo: 'skill' | 'agente' | 'comando'
  onClose: () => void
  onStarted: (conversationId: string) => void
}): ReactElement {
  const client = useClient()
  const [tipo, setTipo] = useState(initial)
  const [pedido, setPedido] = useState('')
  const [destino, setDestino] = useState<ClaudeDestino>({ tipo: 'perfil' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  return (
    <Modal title={`Criar com o Claude em ${profile.name}`} onClose={onClose}>
      <div className="modal-body claude-modal-wide">
        <div className="jira-filters">
          {(['skill', 'agente', 'comando'] as const).map((k) => (
            <button
              key={k}
              className={`chip chip-btn ${tipo === k ? 'on' : ''}`}
              onClick={() => {
                setTipo(k)
                if (k !== 'skill' && destino.tipo === 'time') setDestino({ tipo: 'perfil' })
              }}
            >
              {k[0].toUpperCase() + k.slice(1)}
            </button>
          ))}
        </div>
        <label className="field">
          <span className="field-label">O que {tipo === 'agente' ? 'o agente' : tipo === 'skill' ? 'a skill' : 'o comando'} deve fazer</span>
          <textarea
            className="input textarea"
            autoFocus
            rows={5}
            value={pedido}
            onChange={(e) => setPedido(e.target.value)}
            placeholder={
              tipo === 'agente'
                ? 'Ex.: um agente que revisa migrations do Laravel antes do PR e aponta riscos de lock em tabela grande'
                : 'Ex.: quando eu pedir o resumo do dia, liste as conversas de hoje, o que foi feito e o que ficou pendente'
            }
          />
        </label>
        <DestinoPicker profile={profile} config={config} value={destino} onChange={setDestino} timeOk={tipo === 'skill'} />
        <p className="field-help">
          Abre uma conversa em Conversas, já na pasta de destino. O Claude escreve o arquivo no lugar certo
          {destino.tipo === 'time' ? '; o envio para o time só acontece depois de você ver o diff e confirmar aqui' : ''}.
        </p>
        {error && <p className="form-error">{error}</p>}
        <footer className="modal-foot">
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button
            className="btn btn-primary"
            disabled={busy || !pedido.trim()}
            onClick={async () => {
              setBusy(true)
              setError(undefined)
              try {
                const r = await client.createWithClaude(profile.id, { kind: tipo, pedido, destino })
                onStarted(r.conversation.id)
              } catch (e) {
                setError(errMsg(e))
                setBusy(false)
              }
            }}
          >
            <WandSparkles size={14} /> Abrir conversa
          </button>
        </footer>
      </div>
    </Modal>
  )
}

// ---------- adicionar: repositório git ou plugin ----------

function RepoDialog({
  profile,
  config,
  onClose,
  onTime
}: {
  profile: Profile
  config: ClaudeConfig
  onClose: () => void
  onTime: (d: TimeDraft) => void
}): ReactElement {
  const client = useClient()
  const [fonte, setFonte] = useState('')
  const [scan, setScan] = useState<RepoScan>()
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [destino, setDestino] = useState<ClaudeDestino>({ tipo: 'perfil' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [result, setResult] = useState<ImportResult>()
  const onlySkills = scan?.tipo === 'itens' && [...sel].every((id) => id.startsWith('skill|'))

  return (
    <Modal title="Instalar de um repositório git ou plugin" onClose={onClose}>
      <div className="modal-body claude-modal-wide">
        {result ? (
          <>
            <p className="claude-ok">
              <Check size={15} /> {result.importados.length ? `Instalado: ${result.importados.join(', ')}.` : 'Nada instalado.'}
            </p>
            {[...result.avisos, ...result.erros].length > 0 && (
              <ul className="claude-notes">
                {[...result.avisos, ...result.erros].map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            )}
            <footer className="modal-foot">
              <button className="btn btn-primary" onClick={onClose}>
                Pronto
              </button>
            </footer>
          </>
        ) : (
          <>
            <label className="field">
              <span className="field-label">Repositório ou plugin</span>
              <div className="field-row">
                <input
                  className="input mono"
                  autoFocus
                  value={fonte}
                  onChange={(e) => setFonte(e.target.value)}
                  placeholder="dono/repositório, https://…git ou plugin@marketplace"
                />
                <button
                  className="btn"
                  disabled={busy || !fonte.trim()}
                  onClick={async () => {
                    setBusy(true)
                    setError(undefined)
                    try {
                      const s = await client.scanRepo(profile.id, fonte)
                      setScan(s)
                      setSel(new Set(s.tipo === 'marketplace' ? s.plugins.map((p) => p.name) : s.itens.map((i) => i.id)))
                    } catch (e) {
                      setError(errMsg(e))
                    } finally {
                      setBusy(false)
                    }
                  }}
                >
                  Procurar
                </button>
              </div>
            </label>
            {scan && (
              <div className="claude-mac-list">
                <section className="claude-mac-group">
                  <h3>{scan.tipo === 'marketplace' ? 'Plugins (instalados pelo Claude Code do perfil)' : 'Skills, agentes e comandos'}</h3>
                  {(scan.tipo === 'marketplace'
                    ? scan.plugins.map((p) => ({ id: p.name, name: p.name, description: p.description }))
                    : scan.itens.map((i) => ({ id: i.id, name: `${i.kind === 'comando' ? '/' : ''}${i.name}`, description: `${i.kind} · ${i.description}` }))
                  ).map((i) => (
                    <label key={i.id} className="claude-mac-item">
                      <input
                        type="checkbox"
                        checked={sel.has(i.id)}
                        onChange={() =>
                          setSel((s) => {
                            const n = new Set(s)
                            if (n.has(i.id)) n.delete(i.id)
                            else n.add(i.id)
                            return n
                          })
                        }
                      />
                      <span className="claude-mac-text">
                        <span className="claude-mac-name">{i.name}</span>
                        {i.description && <span className="claude-mac-desc">{i.description}</span>}
                      </span>
                    </label>
                  ))}
                </section>
              </div>
            )}
            {scan?.tipo === 'itens' && <DestinoPicker profile={profile} config={config} value={destino} onChange={setDestino} timeOk={onlySkills} />}
            {error && <p className="form-error">{error}</p>}
            <footer className="modal-foot">
              <button className="btn" onClick={onClose}>
                Cancelar
              </button>
              <button
                className="btn btn-primary"
                disabled={busy || !scan || !sel.size}
                onClick={async () => {
                  if (!scan) return
                  setBusy(true)
                  setError(undefined)
                  try {
                    const r = await client.installFromRepo(profile.id, {
                      token: scan.token,
                      plugins: scan.tipo === 'marketplace' ? [...sel] : undefined,
                      itens: scan.tipo === 'itens' ? [...sel] : undefined,
                      destino
                    })
                    if (r.time) onTime(r.time)
                    else setResult(r)
                  } catch (e) {
                    setError(errMsg(e))
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                Instalar ({sel.size})
              </button>
            </footer>
          </>
        )}
      </div>
    </Modal>
  )
}

// ---------- destino Time: diff e confirmação ----------

function DiffView({ diff }: { diff: string }): ReactElement {
  return (
    <pre className="claude-diff">
      {diff.split('\n').map((l, i) => (
        <span
          key={i}
          className={
            l.startsWith('+++') || l.startsWith('---') || l.startsWith('diff ') || l.startsWith('index ')
              ? 'd-meta'
              : l.startsWith('+')
                ? 'd-add'
                : l.startsWith('-')
                  ? 'd-del'
                  : l.startsWith('@@')
                    ? 'd-hunk'
                    : ''
          }
        >
          {l}
          {'\n'}
        </span>
      ))}
    </pre>
  )
}

function TimeDialog({ profile, repositorio, draft: initial, onClose }: { profile: Profile; repositorio: string; draft: TimeDraft; onClose: () => void }): ReactElement {
  const client = useClient()
  const [draft, setDraft] = useState(initial)
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const [sent, setSent] = useState<string>()
  useEffect(() => {
    client
      .getTimeDraft(profile.id)
      .then((d) => d && setDraft(d))
      .catch(() => {})
  }, [client, profile.id])
  return (
    <Modal title={`Enviar para o time (${repositorio})`} onClose={onClose}>
      <div className="modal-body claude-modal-xl">
        {sent ? (
          <>
            <p className="claude-ok">
              <Check size={15} /> Enviado na branch <span className="mono">{draft.branch}</span>.
            </p>
            <p className="field-help">
              Abra o pull request para o time revisar:{' '}
              <a href={sent} target="_blank" rel="noreferrer">
                abrir no GitHub
              </a>
              .
            </p>
            <footer className="modal-foot">
              <button className="btn btn-primary" onClick={onClose}>
                Pronto
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="claude-time-meta">
              <span>
                <GitBranch size={13} /> <span className="mono">{draft.branch}</span>
              </span>
              <span className="mono">{draft.mensagem}</span>
            </div>
            <p className="field-help">
              Preparado numa cópia local do repositório (não é a sua pasta de trabalho). Nada foi para o GitHub ainda: o envio cria a branch acima
              no {repositorio}, para virar pull request.
            </p>
            <ul className="claude-files">
              {draft.arquivos.map((f) => (
                <li key={f} className="mono">
                  {f}
                </li>
              ))}
            </ul>
            <DiffView diff={draft.diff} />
            <label className="claude-confirm">
              <input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
              <span>Vi o diff e quero enviar para {repositorio}.</span>
            </label>
            {error && <p className="form-error">{error}</p>}
            <footer className="modal-foot">
              <button
                className="btn"
                disabled={busy}
                onClick={async () => {
                  setBusy(true)
                  try {
                    await client.discardTimeDraft(profile.id)
                    onClose()
                  } catch (e) {
                    setError(errMsg(e))
                    setBusy(false)
                  }
                }}
              >
                Descartar
              </button>
              <button className="btn" onClick={onClose} disabled={busy}>
                Deixar preparado
              </button>
              <button
                className="btn btn-primary"
                disabled={!ok || busy}
                onClick={async () => {
                  setBusy(true)
                  setError(undefined)
                  try {
                    setSent((await client.sendTimeDraft(profile.id, draft.branch)).url)
                  } catch (e) {
                    setError(errMsg(e))
                  } finally {
                    setBusy(false)
                  }
                }}
              >
                Enviar para o time
              </button>
            </footer>
          </>
        )}
      </div>
    </Modal>
  )
}

// ---------- lixeira, plugins e ver item ----------

const dias = (ms: number): string => {
  const d = Math.max(0, Math.ceil(ms / 864e5))
  return d === 1 ? '1 dia' : `${d} dias`
}

function TrashDialog({ profile, onClose }: { profile: Profile; onClose: () => void }): ReactElement {
  const client = useClient()
  const [list, setList] = useState<TrashEntry[]>()
  const [error, setError] = useState<string>()
  const load = useCallback(() => client.listTrash(profile.id).then(setList).catch((e) => setError(errMsg(e))), [client, profile.id])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <Modal title={`Lixeira de ${profile.name}`} onClose={onClose}>
      <div className="modal-body claude-modal-wide">
        <p className="field-help">O que foi excluído fica aqui por 30 dias e volta para o mesmo lugar ao restaurar.</p>
        {list && list.length === 0 && <p className="muted">A lixeira está vazia.</p>}
        <ul className="claude-list">
          {list?.map((e) => (
            <li key={e.id} className="claude-item">
              <span className="claude-item-icon" aria-hidden="true">
                <KindIcon kind={e.kind === 'instrucoes' ? 'skill' : e.kind} />
              </span>
              <div className="claude-item-main">
                <div className="claude-item-top">
                  <span className="claude-item-name">{e.name}</span>
                  <span className="claude-origem o-perfil">{e.origemLabel}</span>
                </div>
                <p className="claude-item-desc">
                  Excluído em {new Date(e.excluidoEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} · some em{' '}
                  {dias(e.expiraEm - Date.now())}
                </p>
                {e.caminho && <p className="claude-item-detail mono">{e.caminho}</p>}
              </div>
              <div className="claude-item-actions">
                <button
                  className="btn btn-small"
                  onClick={async () => {
                    try {
                      await client.restoreTrash(profile.id, e.id)
                      await load()
                    } catch (err) {
                      setError(errMsg(err))
                    }
                  }}
                >
                  <RotateCcw size={13} /> Restaurar
                </button>
              </div>
            </li>
          ))}
        </ul>
        {error && <p className="form-error">{error}</p>}
      </div>
    </Modal>
  )
}

const PLUGIN_TIPO: Record<ClaudePlugin['tipo'], string> = { sincronizado: 'pela conta do Claude', marketplace: 'marketplace', importado: 'trazido do Mac' }

function PluginsDialog({ profile, plugins, readOnly, onClose }: { profile: Profile; plugins: ClaudePlugin[]; readOnly: boolean; onClose: () => void }): ReactElement {
  const client = useClient()
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState<string>()
  const act = async (p: ClaudePlugin, acao: 'ativar' | 'desativar' | 'desinstalar'): Promise<void> => {
    setBusy(p.id)
    setError(undefined)
    try {
      await client.pluginAction(profile.id, p.id, acao)
    } catch (e) {
      setError(errMsg(e))
    } finally {
      setBusy(undefined)
    }
  }
  const count = (p: ClaudePlugin): string =>
    [
      p.itens.skills && `${p.itens.skills} skills`,
      p.itens.agentes && `${p.itens.agentes} agentes`,
      p.itens.comandos && `${p.itens.comandos} comandos`,
      p.itens.mcps && `${p.itens.mcps} MCPs`
    ]
      .filter(Boolean)
      .join(' · ') || 'sem itens'
  return (
    <Modal title={`Plugins de ${profile.name}`} onClose={onClose}>
      <div className="modal-body claude-modal-wide">
        <p className="field-help">Itens de plugin não se excluem um a um: desative ou desinstale o plugin inteiro.</p>
        {plugins.length === 0 && <p className="muted">Nenhum plugin instalado neste perfil.</p>}
        <ul className="claude-list">
          {plugins.map((p) => (
            <li key={p.id} className={`claude-item ${p.enabled ? '' : 'is-off'}`}>
              <span className="claude-item-icon" aria-hidden="true">
                <Plug size={15} />
              </span>
              <div className="claude-item-main">
                <div className="claude-item-top">
                  <span className="claude-item-name">{p.name}</span>
                  <span className="claude-origem o-plugin">{PLUGIN_TIPO[p.tipo]}</span>
                  {p.version && <span className="claude-meta">v{p.version}</span>}
                  {!p.enabled && <span className="claude-meta">desativado</span>}
                </div>
                {p.description && <p className="claude-item-desc">{p.description}</p>}
                <p className="claude-item-detail">{count(p)}</p>
              </div>
              {!readOnly && (
                <div className="claude-item-actions">
                  <button className="btn btn-small" disabled={busy === p.id} onClick={() => void act(p, p.enabled ? 'desativar' : 'ativar')}>
                    {p.enabled ? <PowerOff size={13} /> : <Power size={13} />} {p.enabled ? 'Desativar' : 'Ativar'}
                  </button>
                  {p.tipo !== 'sincronizado' && (
                    <button className="btn btn-small" disabled={busy === p.id} onClick={() => void act(p, 'desinstalar')}>
                      Desinstalar
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
        {error && <p className="form-error">{error}</p>}
      </div>
    </Modal>
  )
}

function ViewItemDialog({ profile, item, onClose }: { profile: Profile; item: ClaudeItem; onClose: () => void }): ReactElement {
  const client = useClient()
  const [data, setData] = useState<{ texto: string; caminho: string }>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    client
      .getClaudeItem(profile.id, item.id)
      .then(setData)
      .catch((e) => setError(errMsg(e)))
  }, [client, profile.id, item.id])
  return (
    <Modal title={item.kind === 'comando' ? `/${item.name}` : item.name} onClose={onClose}>
      <div className="modal-body claude-modal-xl">
        <p className="field-help">
          <span className={`claude-origem ${ORIGEM_CLASS[item.origem]}`}>{item.origemLabel}</span>{' '}
          {data && <span className="mono">{data.caminho}</span>}
        </p>
        {error && <p className="form-error">{error}</p>}
        {data && <pre className="claude-diff claude-source">{data.texto}</pre>}
      </div>
    </Modal>
  )
}
