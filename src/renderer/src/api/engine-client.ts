// Cliente do motor local: HTTP para pedidos, WebSocket para eventos ao vivo.
// É o mesmo contrato que o celular vai usar (SPEC seção 18).
import type {
  AccountUsage,
  ResumoGasto,
  ArquivoTexto,
  Account,
  ClaudeConfig,
  ImportResult,
  MacItem,
  RepoScan,
  TimeDraft,
  TrashEntry,
  Attachment,
  CloseResult,
  Conversation,
  EngineEvent,
  JiraBoard,
  JiraStatus,
  JiraTransition,
  JiraTransitionResult,
  Message,
  ModelOption,
  Painel,
  PauloozaClient,
  Profile,
  Project,
  SidebarOrder,
  StartResult
} from './types'

export interface EngineInfo {
  url: string
  token: string
}

export function createEngineClient(getInfo: () => Promise<EngineInfo>, initial: EngineInfo): PauloozaClient {
  let info = initial

  async function call<T>(method: string, path: string, body?: unknown, raw?: { body: Blob; type: string; name: string }): Promise<T> {
    const headers: Record<string, string> = { authorization: `Bearer ${info.token}` }
    let payload: BodyInit | undefined
    if (raw) {
      headers['content-type'] = raw.type
      headers['x-file-name'] = encodeURIComponent(raw.name)
      payload = raw.body
    } else if (body !== undefined) {
      headers['content-type'] = 'application/json'
      payload = JSON.stringify(body)
    }
    let res: Response
    try {
      res = await fetch(`${info.url}${path}`, { method, headers, body: payload })
    } catch {
      // O motor pode ter reiniciado em outra porta.
      info = await getInfo()
      res = await fetch(`${info.url}${path}`, { method, headers: { ...headers, authorization: `Bearer ${info.token}` }, body: payload })
    }
    if (!res.ok) {
      let msg = `Erro ${res.status}`
      try {
        msg = ((await res.json()) as { error?: string }).error ?? msg
      } catch {
        /* sem corpo */
      }
      // status: quem chama distingue (ex.: 409 = o arquivo mudou no disco).
      throw Object.assign(new Error(msg), { status: res.status })
    }
    if (res.status === 204 || res.status === 202) return undefined as T
    return (await res.json()) as T
  }

  // Um único WebSocket para todos os assinantes, com reconexão.
  const listeners = new Set<(ev: EngineEvent) => void>()
  let ws: WebSocket | null = null
  let retry = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const dispatch = (ev: EngineEvent): void => listeners.forEach((l) => l(ev))

  function connect(): void {
    if (ws || listeners.size === 0) return
    const sock = new WebSocket(`${info.url.replace(/^http/, 'ws')}/eventos?token=${encodeURIComponent(info.token)}`)
    ws = sock
    sock.onopen = () => {
      retry = 0
      dispatch({ type: 'connection', state: 'conectado' })
    }
    sock.onmessage = (e) => {
      try {
        dispatch(JSON.parse(String(e.data)) as EngineEvent)
      } catch {
        /* ignora */
      }
    }
    sock.onclose = () => {
      ws = null
      if (listeners.size === 0) return
      dispatch({ type: 'connection', state: 'desconectado' })
      const delay = Math.min(5000, 300 * 2 ** retry++)
      timer = setTimeout(async () => {
        try {
          info = await getInfo()
        } catch {
          /* tenta de novo com o que tem */
        }
        connect()
      }, delay)
    }
  }

  return {
    listProfiles: () => call<Profile[]>('GET', '/perfis'),
    getMessages: (id) => call<Message[]>('GET', `/conversas/${encodeURIComponent(id)}/mensagens`),
    getPainel: (id) => call<Painel>('GET', `/projetos/${encodeURIComponent(id)}/painel`),
    criarTarefaPainel: (id, tarefa) => call<Painel>('POST', `/projetos/${encodeURIComponent(id)}/painel/tarefas`, tarefa),
    editarTarefaPainel: (id, tarefaId, mudanca) =>
      call<Painel>('PATCH', `/projetos/${encodeURIComponent(id)}/painel/tarefas/${encodeURIComponent(tarefaId)}`, mudanca),
    excluirTarefaPainel: (id, tarefaId) =>
      call<Painel>('DELETE', `/projetos/${encodeURIComponent(id)}/painel/tarefas/${encodeURIComponent(tarefaId)}`),
    getSidebarOrder: () => call<SidebarOrder>('GET', '/ordem'),
    saveSidebarOrder: (order) => call<void>('PUT', '/ordem', order),
    subscribe(onEvent) {
      listeners.add(onEvent)
      connect()
      return () => {
        listeners.delete(onEvent)
        if (listeners.size === 0) {
          clearTimeout(timer)
          ws?.close()
          ws = null
        }
      }
    },
    updateProfile: (id, settings) => call<Profile>('PATCH', `/perfis/${id}`, settings),
    refreshAccount: (id) => call<Account>('POST', `/perfis/${id}/conta/verificar`),
    loginAccount: (id) => call<Account>('POST', `/perfis/${id}/conta/entrar`),
    cancelLogin: (id) => call<void>('POST', `/perfis/${id}/conta/cancelar`),
    startConversation: (id, text, attachmentIds) =>
      call<StartResult>('POST', `/perfis/${id}/conversas`, { text, attachmentIds }),
    moveConversation: (id, projectId, index) =>
      call<void>('PATCH', `/conversas/${encodeURIComponent(id)}`, { projectId, index }),
    createProject: (profileId, name) => call<Project>('POST', `/perfis/${profileId}/projetos`, { name }),
    updateProject: (id, settings) => call<Project>('PATCH', `/projetos/${encodeURIComponent(id)}`, settings),
    createConversation: (projectId) => call<Conversation>('POST', `/projetos/${encodeURIComponent(projectId)}/conversas`),
    renameConversation: (id, title) => call<void>('PATCH', `/conversas/${encodeURIComponent(id)}`, { title }),
    uploadAttachment: (file) =>
      call<Attachment>('POST', '/anexos', undefined, { body: file, type: file.type, name: file.name || 'anexo' }),
    createAgente: (profileId, input) => call<Conversation>('POST', `/perfis/${profileId}/agentes`, input),
    updateAgente: (id, input) => call<void>('PATCH', `/agentes/${encodeURIComponent(id)}`, input),
    runAgente: (id) => call<void>('POST', `/agentes/${encodeURIComponent(id)}/rodar`),
    listModels: (profileId) => call<ModelOption[]>('GET', `/perfis/${profileId}/modelos`),
    setModel: (id, modelo) => call<void>('PATCH', `/conversas/${encodeURIComponent(id)}`, { modelo }),
    terminalUrl: async (id, cols, rows) => {
      try {
        info = await getInfo() // o motor pode ter reiniciado em outra porta
      } catch {
        /* usa o que tem */
      }
      const q = new URLSearchParams({ token: info.token, conversa: id, cols: String(cols), rows: String(rows) })
      return `${info.url.replace(/^http/, 'ws')}/terminal?${q}`
    },
    attachmentUrl: (a) => `${info.url}/anexos/${encodeURIComponent(a.id)}?token=${encodeURIComponent(info.token)}`,
    sendMessage: (id, text, attachmentIds) =>
      call<void>('POST', `/conversas/${encodeURIComponent(id)}/mensagens`, { text, attachmentIds }),
    interrupt: (id) => call<void>('POST', `/conversas/${encodeURIComponent(id)}/interromper`),
    answerPermission: (id, requestId, decision) =>
      call<void>('POST', `/conversas/${encodeURIComponent(id)}/permissoes/${encodeURIComponent(requestId)}`, { decision }),
    markSeen: (id) => call<void>('POST', `/conversas/${encodeURIComponent(id)}/visto`),
    closeConversation: (id, choice) =>
      call<CloseResult>('POST', `/conversas/${encodeURIComponent(id)}/encerrar`, choice ? { choice } : {}),
    reopenConversation: (id) =>
      call<{ conversation: Conversation; projectId: string }>('POST', `/conversas/${encodeURIComponent(id)}/reabrir`),
    getMemory: (id) => call<{ texto: string; caminho: string }>('GET', `/projetos/${encodeURIComponent(id)}/memoria`),
    listMarkdown: (conversationId) => call<{ pasta: string | null; arquivos: string[] }>('GET', `/conversas/${encodeURIComponent(conversationId)}/markdown`),
    readFile: (conversationId, caminho) =>
      call<ArquivoTexto>('GET', `/arquivo?conversa=${encodeURIComponent(conversationId)}&caminho=${encodeURIComponent(caminho)}`),
    saveFile: (conversationId, caminho, texto, mtime, forcar) =>
      call<{ mtime: number }>('PUT', '/arquivo', { conversa: conversationId, caminho, texto, mtime, forcar }),
    getGasto: (profileId, dias) => call<ResumoGasto>('GET', `/perfis/${encodeURIComponent(profileId)}/gasto?dias=${dias}`),
    getUsage: (profileId, novo) => call<AccountUsage>('GET', `/perfis/${encodeURIComponent(profileId)}/uso${novo ? '?novo=1' : ''}`),
    continueAnyway: (id) => call<void>('POST', `/conversas/${encodeURIComponent(id)}/continuar`),
    cancelReminder: (id) => call<void>('DELETE', `/lembretes/${encodeURIComponent(id)}`),
    getJira: () => call<JiraStatus>('GET', '/jira'),
    connectJira: () => call<JiraStatus>('POST', '/jira/conectar'),
    cancelJira: () => call<void>('POST', '/jira/cancelar'),
    disconnectJira: () => call<JiraStatus>('POST', '/jira/desconectar'),
    setJiraFilter: (projetos) => call<JiraStatus>('PATCH', '/jira', { projetos }),
    getJiraBoard: (novo) => call<JiraBoard>('GET', `/jira/quadro${novo ? '?novo=1' : ''}`),
    getJiraTransitions: (key) => call<JiraTransition[]>('GET', `/jira/cards/${encodeURIComponent(key)}/transicoes`),
    transitionJira: (key, transitionId, valores) =>
      call<JiraTransitionResult>('POST', `/jira/cards/${encodeURIComponent(key)}/transicoes`, { transitionId, valores }),
    openJiraConversation: (key) => call<StartResult>('POST', `/jira/cards/${encodeURIComponent(key)}/conversa`),

    getClaudeConfig: (id) => call<ClaudeConfig>('GET', `/perfis/${id}/claude`),
    getClaudeItem: (id, itemId) => call<{ texto: string; caminho: string }>('GET', `/perfis/${id}/claude/item?id=${encodeURIComponent(itemId)}`),
    saveClaudeInstructions: (id, texto) => call<void>('PUT', `/perfis/${id}/claude/instrucoes`, { texto }),
    listMacItems: (id) => call<MacItem[]>('GET', `/perfis/${id}/claude/mac`),
    importFromMac: (id, ids) => call<ImportResult>('POST', `/perfis/${id}/claude/mac/importar`, { ids }),
    addClaudeItem: (id, item) => call<{ time?: TimeDraft }>('POST', `/perfis/${id}/claude/itens`, item),
    createWithClaude: (id, body) => call<StartResult>('POST', `/perfis/${id}/claude/criar-com-claude`, body),
    deleteClaudeItem: (id, itemId) => call<void>('POST', `/perfis/${id}/claude/excluir`, { id: itemId }),
    pluginAction: (id, pluginId, acao) => call<void>('POST', `/perfis/${id}/claude/plugins`, { id: pluginId, acao }),
    scanRepo: (id, fonte) => call<RepoScan>('POST', `/perfis/${id}/claude/repositorio`, { fonte }),
    installFromRepo: (id, body) => call<ImportResult & { time?: TimeDraft }>('POST', `/perfis/${id}/claude/repositorio/instalar`, body),
    getTimeDraft: (id) => call<TimeDraft | null>('GET', `/perfis/${id}/claude/time`),
    sendTimeDraft: (id, branch) => call<{ url: string }>('POST', `/perfis/${id}/claude/time/enviar`, { branch, confirmo: true }),
    discardTimeDraft: (id) => call<void>('POST', `/perfis/${id}/claude/time/descartar`),
    listTrash: (id) => call<TrashEntry[]>('GET', `/perfis/${id}/claude/lixeira`),
    restoreTrash: (id, trashId) => call<void>('POST', `/perfis/${id}/claude/lixeira/${encodeURIComponent(trashId)}/restaurar`)
  }
}
