// Notificações do macOS (SPEC seção 13): o que notificar, com que texto e se toca som.
// Som só quando algo espera o Paulo (permissão, pergunta, erro, lembrete); o resto é silencioso.
// Sem dependências do Electron, para os testes rodarem com `node --test`.

export interface NotifyMessage {
  id?: string
  role: string
  text: string
  detail?: string
  lembrete?: boolean
  streaming?: boolean
  permission?: { state: string }
  execucao?: { estado: string; resumo?: string }
}

export interface NotifyConversation {
  id: string
  title: string
  status: string
  voltaAs?: string
  profileId: string
  profileName: string
  projectName: string
  fixed?: boolean
}

export interface NotificationSpec {
  /** Chave para não notificar a mesma coisa duas vezes. */
  key: string
  title: string
  subtitle: string
  body: string
  sound: boolean
}

const ERROR_NOTICES = /^(O Claude Code parou com um erro|O turno terminou com erro|A conta do Claude do perfil|Não consegui encerrar|Não encerrei)/

/** Texto corrido de um markdown, curto. */
export function plain(md: string, max = 160): string {
  const t = md
    .replace(/```[\s\S]*?```/g, ' (código) ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/~~/g, '')
    .replace(/[*_>|]/g, '')
    .replace(/^\s*[-+]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

/** A resposta termina com uma pergunta ao Paulo? */
export function asksSomething(md: string): boolean {
  const tail = md.replace(/```[\s\S]*?```/g, '').trim().slice(-300)
  return /\?\s*[)*_"'»]*\s*$/.test(tail)
}

const subtitleOf = (c: NotifyConversation): string => (c.fixed ? c.profileName : `${c.profileName} · ${c.projectName}`)

/**
 * A conversa passou a esperar o Paulo: decide pela última coisa que aconteceu nela.
 * Devolve undefined se não há o que avisar (ex.: ainda escrevendo).
 */
export function forWaiting(c: NotifyConversation, messages: NotifyMessage[]): NotificationSpec | undefined {
  const subtitle = subtitleOf(c)
  const pending = [...messages].reverse().find((m) => m.role === 'permissao' && m.permission?.state === 'pendente')
  if (pending)
    return {
      key: `perm:${c.id}:${pending.id}`,
      title: c.title,
      subtitle,
      body: `Pede permissão: ${pending.text}${pending.detail ? ` · ${plain(pending.detail, 110)}` : ''}`,
      sound: true
    }
  // Agente automático que avisou de uma novidade (e o Paulo ainda não respondeu depois).
  let exec = -1
  for (let i = messages.length - 1; i >= 0 && exec < 0; i--) if (messages[i].execucao) exec = i
  const run = exec >= 0 ? messages[exec] : undefined
  if (run?.execucao?.estado === 'novidade' && run.execucao.resumo && !messages.slice(exec + 1).some((m) => m.role === 'paulo'))
    return { key: `novidade:${c.id}:${run.id}`, title: c.title, subtitle, body: plain(run.execucao.resumo), sound: true }
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m.role === 'aviso' && ERROR_NOTICES.test(m.text))
      return { key: `erro:${c.id}:${m.id}`, title: c.title, subtitle, body: plain(m.text), sound: true }
    if (m.role === 'claude') {
      if (m.streaming || !m.text.trim()) return undefined
      const pergunta = asksSomething(m.text)
      return { key: `resp:${c.id}:${m.id}`, title: c.title, subtitle, body: plain(m.text), sound: pergunta }
    }
    if (m.role === 'paulo') return undefined
  }
  return undefined
}

/** Um lembrete tocou na conversa. */
export function forReminder(c: NotifyConversation, m: NotifyMessage): NotificationSpec {
  return { key: `lembrete:${c.id}:${m.id}`, title: c.title, subtitle: subtitleOf(c), body: plain(m.text), sound: true }
}

/** A conversa pausou pelo limite de uso (silencioso). */
export function forPause(c: NotifyConversation): NotificationSpec {
  const volta = c.voltaAs ? (/^\d/.test(c.voltaAs) ? `volta às ${c.voltaAs}` : `volta ${c.voltaAs}`) : 'volta quando a janela renovar'
  return {
    key: `pausa:${c.id}:${c.voltaAs ?? ''}`,
    title: c.title,
    subtitle: subtitleOf(c),
    body: `Pausada pelo limite de uso do projeto; ${volta}.`,
    sound: false
  }
}

/** Não avisa o que o Paulo já está vendo: app em primeiro plano e esta conversa aberta. */
export function shouldShow(conversationId: string, focused: boolean, current: string | null): boolean {
  return !(focused && current === conversationId)
}
