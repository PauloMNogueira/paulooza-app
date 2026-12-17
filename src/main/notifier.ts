// Notificações nativas do macOS (SPEC seção 13). O processo principal escuta os eventos do motor
// (o mesmo WebSocket da tela) e avisa quando uma conversa passa a esperar o Paulo, quando um
// lembrete toca e quando uma conversa pausa pelo limite. Clicar abre a conversa certa.
// O ícone no Dock mostra quantas conversas esperam o Paulo.
import { app, Notification, type BrowserWindow } from 'electron'
import WebSocket from 'ws'
import { forPause, forReminder, forWaiting, shouldShow, type NotificationSpec, type NotifyConversation, type NotifyMessage } from './notify-rules'

type EngineInfo = { url: string; token: string }
type Conv = { id: string; title: string; status: string; voltaAs?: string; silenciada?: boolean; workers?: { id: string; title: string; status: string }[] }
type Proj = { name: string; fixed?: boolean; agentes?: boolean; conversations: Conv[]; painelWorkers?: Conv[] }
type Prof = { id: string; name: string; projects: Proj[] }
type Ev =
  | { type: 'conversation.status'; conversationId: string; status: string }
  | { type: 'message.added'; conversationId: string; message: NotifyMessage }
  | { type: 'profiles.changed' }
  | { type: string }

const testRefs = new Set<Notification>() // segura a referência até o macOS mostrar

/**
 * Dispara uma notificação na hora (menu Desenvolvimento › Testar notificação), mesmo com o app
 * em primeiro plano. Registra no log se o macOS entregou ou recusou.
 */
export function testNotification(log: (...a: unknown[]) => void): void {
  if (!Notification.isSupported()) {
    log('[notificações] teste: Notification.isSupported() = false')
    return
  }
  const n = new Notification({ title: 'Paulooza', subtitle: 'Teste', body: 'Se você está lendo isto, as notificações funcionam.' })
  n.on('show', () => log('[notificações] teste: entregue'))
  n.on('failed', (_e, error) => log('[notificações] teste: falhou:', error))
  n.show()
  testRefs.add(n)
  setTimeout(() => testRefs.delete(n), 60_000)
}
export function startNotifier(opts: {
  engineInfo: () => Promise<EngineInfo>
  window: () => BrowserWindow | null
  /** Conversa aberta na tela (a tela avisa quando muda). */
  current: () => string | null
  open: (profileId: string, conversationId: string) => void
  log: (...a: unknown[]) => void
}): () => void {
  const seen = new Set<string>()
  const live = new Set<Notification>() // segura a referência: sem isso o clique se perde
  let ws: WebSocket | null = null
  let stopped = false
  let retry: NodeJS.Timeout | undefined
  let badgeTimer: NodeJS.Timeout | undefined

  const api = async <T>(path: string): Promise<T> => {
    const { url, token } = await opts.engineInfo()
    const res = await fetch(`${url}${path}`, { headers: { authorization: `Bearer ${token}` } })
    if (!res.ok) throw new Error(`${path}: ${res.status}`)
    return (await res.json()) as T
  }

  const find = (profiles: Prof[], id: string): NotifyConversation | undefined => {
    for (const p of profiles)
      for (const pr of p.projects) {
        const c = pr.conversations.find((x) => x.id === id)
        if (c) return { ...c, profileId: p.id, profileName: p.name, projectName: pr.name, fixed: pr.fixed && !pr.agentes }
        const pw = pr.painelWorkers?.find((x) => x.id === id)
        if (pw) return { ...pw, profileId: p.id, profileName: p.name, projectName: `${pr.name} · Painel`, fixed: false }
        // Worker: aparece com o nome da conversa principal no subtítulo.
        for (const parent of pr.conversations) {
          const w = parent.workers?.find((x) => x.id === id)
          if (w) return { ...w, profileId: p.id, profileName: p.name, projectName: `${pr.name} · ${parent.title}`, fixed: false }
        }
      }
    return undefined
  }

  const updateBadge = (profiles: Prof[]): void => {
    const n = profiles.flatMap((p) => p.projects).flatMap((p) => [...p.conversations, ...(p.painelWorkers ?? [])]).flatMap((c) => [c, ...(c.workers ?? [])]).filter((c) => c.status === 'esperando').length
    if (process.platform === 'darwin') app.dock?.setBadge(n ? String(n) : '')
  }
  const refreshBadge = (): void => {
    clearTimeout(badgeTimer)
    badgeTimer = setTimeout(() => void api<Prof[]>('/perfis').then(updateBadge).catch(() => {}), 400)
  }

  const show = (c: NotifyConversation, spec: NotificationSpec | undefined): void => {
    if (!spec || seen.has(spec.key)) return
    seen.add(spec.key)
    if (seen.size > 2000) seen.clear()
    const win = opts.window()
    const focused = !!win && win.isFocused() && win.isVisible() && !win.isMinimized()
    if (!shouldShow(c.id, focused, opts.current())) return
    // Teste: só registra o que seria notificado (não aparece nada na tela).
    if (process.env.PAULOOZA_NOTIFY_DRY) {
      console.log(`PAULOOZA_NOTIFY ${JSON.stringify({ ...spec, conversationId: c.id, focused })}`)
      return
    }
    if (!Notification.isSupported()) return
    const n = new Notification({ title: spec.title, subtitle: spec.subtitle, body: spec.body, silent: !spec.sound })
    live.add(n)
    const drop = (): void => void live.delete(n)
    n.on('click', () => {
      drop()
      opts.open(c.profileId, c.id)
    })
    n.on('close', drop)
    n.on('show', () => opts.log('[notificações] entregue:', spec.title))
    n.on('failed', (_e, error) => {
      drop()
      opts.log('[notificações] falhou:', error)
    })
    n.show()
    setTimeout(drop, 10 * 60_000)
  }

  const handle = async (ev: Ev): Promise<void> => {
    if (ev.type === 'conversation.status' || ev.type === 'profiles.changed') refreshBadge()
    if (ev.type === 'conversation.status') {
      const e = ev as { conversationId: string; status: string }
      if (e.status !== 'esperando' && e.status !== 'pausado') return
      const profiles = await api<Prof[]>('/perfis')
      const c = find(profiles, e.conversationId)
      if (!c) return
      // Novidade de agente no horário de silêncio do perfil: fica esperando, sem notificar.
      if ((c as { silenciada?: boolean }).silenciada) return
      if (e.status === 'pausado') return show(c, forPause(c))
      const messages = await api<NotifyMessage[]>(`/conversas/${encodeURIComponent(c.id)}/mensagens`)
      show(c, forWaiting(c, messages))
    } else if (ev.type === 'message.added') {
      const e = ev as { conversationId: string; message: NotifyMessage }
      if (!e.message.lembrete) return
      const c = find(await api<Prof[]>('/perfis'), e.conversationId)
      if (c) show(c, forReminder(c, e.message))
    }
  }

  const connect = async (): Promise<void> => {
    if (stopped) return
    try {
      const { url, token } = await opts.engineInfo()
      ws = new WebSocket(`${url.replace(/^http/, 'ws')}/eventos?token=${encodeURIComponent(token)}`)
      ws.on('open', refreshBadge)
      ws.on('message', (data) => {
        let ev: Ev
        try {
          ev = JSON.parse(String(data)) as Ev
        } catch {
          return
        }
        handle(ev).catch((e) => opts.log('[notificações]', e instanceof Error ? e.message : e))
      })
      ws.on('close', () => {
        ws = null
        if (!stopped) retry = setTimeout(() => void connect(), 2000)
      })
      ws.on('error', () => ws?.close())
    } catch {
      if (!stopped) retry = setTimeout(() => void connect(), 2000)
    }
  }
  void connect()

  return () => {
    stopped = true
    clearTimeout(retry)
    clearTimeout(badgeTimer)
    ws?.close()
  }
}
