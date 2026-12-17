import { useEffect, useState, type ReactElement } from 'react'
import { CircleAlert, ExternalLink, Folder, FolderPlus, LogIn, RefreshCw, UserRound, X } from 'lucide-react'
import { useClient, type Account, type JiraStatus, type Profile } from '@/api'
import { Blob, type Variant } from '@/identity'
import { StatusIcon } from './StatusIcon'
import { TopBar } from './Views'
import { JiraConnect } from './JiraView'
import { GastoSection } from './Gasto'

const PLANOS: Record<string, string> = { pro: 'Pro', max: 'Max', team: 'Team', enterprise: 'Enterprise', free: 'Gratuito' }

/** Tela do perfil: conta do Claude, pastas-raiz e instruções gerais. */
export function ProfileView({
  profile,
  variant,
  jira,
  terminalOpen,
  onToggleTerminal
}: {
  profile: Profile
  variant: Variant
  /** Só no Trabalho: a conexão com o Jira. */
  jira?: JiraStatus
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  const client = useClient()
  const [roots, setRoots] = useState(profile.roots)
  const [instructions, setInstructions] = useState(profile.instructions)
  const [repoTime, setRepoTime] = useState(profile.repoTime ?? '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string>()

  // Outro perfil ou mudança vinda do motor: recomeça do que está salvo.
  useEffect(() => {
    setRoots(profile.roots)
    setInstructions(profile.instructions)
    setRepoTime(profile.repoTime ?? '')
    setError(undefined)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id, profile.roots.join('|'), profile.instructions, profile.repoTime])

  const dirty =
    roots.join('|') !== profile.roots.join('|') || instructions !== profile.instructions || repoTime.trim() !== (profile.repoTime ?? '')

  const save = async (): Promise<void> => {
    setSaving(true)
    setError(undefined)
    try {
      await client.updateProfile(profile.id, { roots, instructions, repoTime: repoTime.trim() || null })
      setSaved(true)
      setTimeout(() => setSaved(false), 1800)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="center">
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <div className="title-block">
          <span className="conv-sub">Perfil</span>
        </div>
      </TopBar>
      <div className="painel">
        <div className="painel-inner profile-inner">
          <header className="profile-head">
            <span className="profile-mark" aria-hidden="true">
              <Blob kind={variant.blob} seed={profile.id === 'pessoal' ? 5 : 13} color="var(--accent)" className="profile-blob" drops={false} />
              <span className="profile-mark-initial">{profile.initial}</span>
            </span>
            <h1 className="display-title">{profile.name}</h1>
          </header>

          <section className="painel-section">
            <h2>Conta do Claude</h2>
            <AccountCard profile={profile} />
          </section>

          {profile.id === 'trabalho' && (
            <section className="painel-section">
              <h2>Jira</h2>
              <JiraConnect status={jira} />
            </section>
          )}

          <section className="painel-section">
            <h2>Pastas-raiz</h2>
            <p className="section-help">
              O app só procura pastas de projeto aqui dentro, nunca no computador inteiro. Pasta nova de projeto é criada
              na primeira.
            </p>
            <ul className="folder-list">
              {roots.map((r) => (
                <li key={r} className="folder-item">
                  <Folder size={14} />
                  <span className="mono folder-path">{r}</span>
                  <button
                    className="icon-btn"
                    aria-label={`Tirar ${r}`}
                    title="Tirar das pastas-raiz (a pasta continua no disco)"
                    disabled={roots.length === 1}
                    onClick={() => setRoots((list) => list.filter((x) => x !== r))}
                  >
                    <X size={13} />
                  </button>
                </li>
              ))}
            </ul>
            <button
              className="btn"
              onClick={async () => {
                const chosen = await window.paulooza?.chooseFolder(roots[0])
                if (chosen && !roots.includes(chosen)) setRoots((list) => [...list, chosen])
              }}
            >
              <FolderPlus size={14} /> Adicionar pasta-raiz…
            </button>
          </section>

          <section className="painel-section">
            <h2>Instruções gerais</h2>
            <p className="section-help">Valem para todas as conversas de {profile.name}, somadas às do Claude Code da conta.</p>
            <textarea
              className="input textarea"
              rows={6}
              value={instructions}
              placeholder={
                profile.id === 'trabalho'
                  ? 'Ex.: Responda em português. Cards do Jira são do projeto ABC. Nunca faça push sem eu pedir.'
                  : 'Ex.: Responda em português e seja direto.'
              }
              onChange={(e) => setInstructions(e.target.value)}
            />
          </section>

          <section className="painel-section">
            <h2>Repositório de skills do time</h2>
            <p className="section-help">
              Opcional. Com ele, a tela Claude ganha o destino Time: a skill vai para uma branch nesse repositório do GitHub, e o
              envio só acontece depois de você ver o diff e confirmar.
            </p>
            <input
              className="input mono"
              value={repoTime}
              placeholder="dono/repositorio (ex.: minha-empresa/agent-skills)"
              spellCheck={false}
              onChange={(e) => setRepoTime(e.target.value)}
            />
          </section>

          <footer className="profile-foot">
            {error && <p className="form-error">{error}</p>}
            {saved && !dirty && <span className="muted">Salvo.</span>}
            <button className="btn btn-primary" disabled={!dirty || saving} onClick={() => void save()}>
              Salvar perfil
            </button>
          </footer>

          <SilencioSection profile={profile} />

          <GastoSection profileId={profile.id} />
        </div>
      </div>
    </main>
  )
}

/** Horário de silêncio dos agentes automáticos (SPEC seção 16): rodam, mas não notificam. */
function SilencioSection({ profile }: { profile: Profile }): ReactElement {
  const client = useClient()
  const s = profile.silencio
  const [on, setOn] = useState(!!s)
  const [inicio, setInicio] = useState(s?.inicio ?? '19:00')
  const [fim, setFim] = useState(s?.fim ?? '08:00')
  const [fds, setFds] = useState(s?.fimDeSemana ?? true)
  const [msg, setMsg] = useState<string>()
  useEffect(() => {
    setOn(!!profile.silencio)
    setInicio(profile.silencio?.inicio ?? '19:00')
    setFim(profile.silencio?.fim ?? '08:00')
    setFds(profile.silencio?.fimDeSemana ?? true)
    setMsg(undefined)
  }, [profile.id, profile.silencio?.inicio, profile.silencio?.fim, profile.silencio?.fimDeSemana, profile.silencio])
  const dirty = on !== !!s || (on && (inicio !== s?.inicio || fim !== s?.fim || fds !== !!s?.fimDeSemana))
  const save = async (): Promise<void> => {
    setMsg(undefined)
    try {
      await client.updateProfile(profile.id, { silencio: on ? { inicio, fim, fimDeSemana: fds } : null })
      setMsg('Salvo.')
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <section className="painel-section">
      <h2>Horário de silêncio dos agentes</h2>
      <p className="section-help">
        Nesse horário os agentes automáticos de {profile.name} continuam rodando, mas guardam as novidades sem notificar. Elas
        ficam esperando você na lateral.
      </p>
      <label className="check">
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} />
        Ligar o horário de silêncio
      </label>
      {on && (
        <div className="silencio-row">
          <span>Das</span>
          <input className="input time" type="time" value={inicio} onChange={(e) => setInicio(e.target.value)} />
          <span>às</span>
          <input className="input time" type="time" value={fim} onChange={(e) => setFim(e.target.value)} />
          <label className="check">
            <input type="checkbox" checked={fds} onChange={(e) => setFds(e.target.checked)} />
            e o fim de semana inteiro
          </label>
        </div>
      )}
      <div className="silencio-foot">
        {msg && <span className={msg === 'Salvo.' ? 'muted' : 'form-error'}>{msg}</span>}
        <button className="btn" disabled={!dirty} onClick={() => void save()}>
          Salvar silêncio
        </button>
      </div>
    </section>
  )
}

function AccountCard({ profile }: { profile: Profile }): ReactElement {
  const client = useClient()
  const a: Account = profile.account
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const waiting = a.login?.state === 'aguardando'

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

  const plano = a.plano ? (PLANOS[a.plano] ?? a.plano) : undefined
  const sub = [a.organizacao, plano && `plano ${plano}`].filter(Boolean).join(' · ')

  return (
    <div className={`account-card ${a.conectada ? 'is-on' : ''}`}>
      <div className="account-main">
        <span className="account-avatar" aria-hidden="true">
          {a.conectada && a.email ? a.email[0].toUpperCase() : <UserRound size={16} />}
        </span>
        <div className="account-who">
          {a.conectada === null ? (
            <span className="account-email muted">Verificando a conta…</span>
          ) : a.conectada ? (
            <>
              <span className="account-email">{a.email ?? 'Conta conectada'}</span>
              {sub && <span className="account-sub">{sub}</span>}
            </>
          ) : (
            <>
              <span className="account-email">Nenhuma conta conectada</span>
              <span className="account-sub">As conversas deste perfil só rodam depois de conectar.</span>
            </>
          )}
        </div>
        <div className="account-actions">
          {a.mode !== 'padrao' && !waiting && (
            <button
              className={`btn ${a.conectada ? '' : 'btn-primary'}`}
              disabled={busy}
              onClick={() => void act(() => client.loginAccount(profile.id))}
            >
              <LogIn size={14} /> {a.conectada ? 'Trocar conta' : 'Conectar conta'}
            </button>
          )}
          <button
            className="icon-btn"
            title="Verificar de novo"
            aria-label="Verificar a conta de novo"
            disabled={busy || waiting}
            onClick={() => void act(() => client.refreshAccount(profile.id))}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </div>

      {waiting && (
        <div className="account-login">
          <StatusIcon status="trabalhando" size={14} />
          <div>
            <p>
              Abrimos o navegador para você entrar na conta do Claude que quer usar em {profile.name}. Quando terminar lá,
              esta tela atualiza sozinha.
            </p>
            <p className="account-login-links">
              {a.login?.url && (
                <a href={a.login.url} target="_blank" rel="noreferrer">
                  <ExternalLink size={12} /> O navegador não abriu? Abrir o login
                </a>
              )}
              <button className="link-btn" onClick={() => void client.cancelLogin(profile.id)}>
                Cancelar
              </button>
            </p>
          </div>
        </div>
      )}
      {a.login?.state === 'erro' && (
        <p className="form-error account-error">
          <CircleAlert size={13} /> {a.login.erro}
        </p>
      )}
      {error && <p className="form-error account-error">{error}</p>}

      <div className="account-mode">
        {a.mode === 'app' && (
          <>
            <span>
              Conta só deste perfil, guardada na pasta do app. O login do Claude Code que você já usa no Terminal fica
              como está.
            </span>
            <button
              className="link-btn"
              disabled={busy}
              onClick={() => void act(() => client.updateProfile(profile.id, { accountMode: 'padrao' }))}
            >
              Usar a conta já logada neste Mac
            </button>
          </>
        )}
        {a.mode === 'padrao' && (
          <>
            <span>
              Usando a conta já logada neste Mac (<span className="mono">~/.claude</span>), sem copiar nada. Para trocar
              essa conta, use o Claude Code no Terminal.
            </span>
            <button
              className="link-btn"
              disabled={busy}
              onClick={() => void act(() => client.updateProfile(profile.id, { accountMode: 'app' }))}
            >
              Usar uma conta só deste perfil
            </button>
          </>
        )}
        {a.mode === 'pasta' && (
          <>
            <span>
              Pasta de configuração do Claude: <span className="mono">{a.configDir}</span>
            </span>
            <button
              className="link-btn"
              disabled={busy}
              onClick={() => void act(() => client.updateProfile(profile.id, { accountMode: 'app' }))}
            >
              Usar uma conta só deste perfil
            </button>
          </>
        )}
      </div>
      <p className="account-note">Trocar de conta vale para conversas novas; cada conversa fica na conta em que nasceu.</p>
    </div>
  )
}
