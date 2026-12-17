import { useState, type ReactElement } from 'react'
import { CircleAlert, FolderPlus } from 'lucide-react'
import { useClient, type Profile } from '@/api'
import { Composer } from './Conversation'
import { StatusIcon } from './StatusIcon'
import { TopBar } from './Views'

/**
 * "+" do perfil (SPEC seção 4): o Paulo só escreve. Pela primeira mensagem o motor decide
 * se é uma frente que já existe, uma frente nova ou uma ação rápida (Conversas).
 */
export function NewConversationView({
  profile,
  onStarted,
  onOpenProfile,
  onNewProject,
  terminalOpen,
  onToggleTerminal
}: {
  profile: Profile
  onStarted: (conversationId: string) => void
  onOpenProfile: () => void
  onNewProject: () => void
  terminalOpen: boolean
  onToggleTerminal: () => void
}): ReactElement {
  const client = useClient()
  const [deciding, setDeciding] = useState<string>()
  const noAccount = profile.account.conectada === false
  const projects = profile.projects.filter((p) => !p.fixed).length

  const start = async (text: string, attachmentIds: string[]): Promise<void> => {
    setDeciding(text || 'Anexo')
    try {
      const r = await client.startConversation(profile.id, text, attachmentIds)
      onStarted(r.conversation.id)
    } catch (e) {
      setDeciding(undefined)
      throw e
    }
  }

  return (
    <main className={`center new-view ${deciding ? 'deciding' : ''}`}>
      <TopBar terminalOpen={terminalOpen} onToggleTerminal={onToggleTerminal}>
        <div className="title-block">
          <span className="conv-sub">Nova conversa em {profile.name}</span>
        </div>
      </TopBar>
      <div className="messages">
        <div className="messages-inner">
          {deciding ? (
            <>
              <div className="msg msg-paulo">
                <div className="bubble">{deciding}</div>
              </div>
              <div className="deciding-line">
                <StatusIcon status="trabalhando" size={13} />
                Escolhendo onde colocar…
              </div>
            </>
          ) : (
            <div className="new-empty">
              <h1 className="new-title">O que vamos fazer?</h1>
              <p className="muted">
                Escreva sem escolher nada. A conversa vai para a frente certa: uma que já existe
                {projects ? ` (${projects} em ${profile.name})` : ''}, uma frente nova ou Conversas, se for coisa rápida.
              </p>
              {noAccount && (
                <p className="new-warn">
                  <CircleAlert size={14} />
                  <span>
                    A conta do Claude de {profile.name} não está conectada.{' '}
                    <button className="link-btn" onClick={onOpenProfile}>
                      Conectar
                    </button>
                  </span>
                </p>
              )}
              <button className="link-btn new-project-link" onClick={onNewProject}>
                <FolderPlus size={13} /> Ou crie um projeto vazio
              </button>
            </div>
          )}
        </div>
      </div>
      <Composer
        key={profile.id}
        conversationId={`nova-${profile.id}`}
        disabled={!!deciding || noAccount}
        placeholder={`Escreva para começar em ${profile.name}…`}
        busy={false}
        onSend={start}
      />
    </main>
  )
}
