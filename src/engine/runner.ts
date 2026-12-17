// Conversas com o Claude Code pelo SDK oficial (query()).
// Cada turno abre um query() com prompt em streaming (fila), retomando a sessão salva.
// Mensagens enviadas durante um turno entram na mesma fila; quando todas tiverem
// resposta, a fila fecha e o processo do Claude Code termina.
import { existsSync, readFileSync } from 'node:fs'
import { join, basename } from 'node:path'
import type {
  CanUseTool,
  PermissionResult,
  PermissionUpdate,
  Query,
  SDKMessage,
  SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'
import type {
  Attachment,
  EngineEvent,
  Message,
  PermissionDecision,
  PermissionMode,
  Status
} from '../renderer/src/api/types'
import { AsyncQueue } from './queue'
import { newId, type AllowRule, type Store, type StoredConversation, type StoredProject } from './store'
import { permissionTitle, summarizeTool, toolInputText, toolResultText } from './tools'
import { expandHome } from './paths'
import { provisionalTitle } from './placer'
import { classify } from './permissions'
import { allowedByRules, mergeRules, rulesForCommand } from './allow-rules'
import { claimFolders, copyRisks, releaseFolders, removeCopy } from './folders'
import { appendMemory, summarize } from './memory'
import { overLimit, voltaAsLabel, type LimitCheck, type UsageReader } from './usage'
import { APP_SERVER, APP_TOOL_PREFIX } from './app-tools'
import { delta, fromModelUsage, type UsoPorModelo } from './gasto'

export { expandHome }

type Emit = (ev: EngineEvent) => void

interface PendingPermission {
  messageId: string
  toolName: string
  input: Record<string, unknown>
  suggestions?: PermissionUpdate[]
  resolve: (r: PermissionResult) => void
}

interface Run {
  q: Query
  queue: AsyncQueue<SDKUserMessage>
  abort: AbortController
  sent: number
  results: number
  /** Mensagem de texto do Claude ainda chegando. */
  streamingId?: string
  /** tool_use_id -> id da mensagem de atividade. */
  tools: Map<string, string>
  pending: Map<string, PendingPermission>
  interrupted: boolean
  /** Interrompido pelo limite de uso (não pelo Paulo). */
  pausing?: boolean
  /** Confere o limite de uso enquanto o Claude trabalha. */
  limitTimer?: NodeJS.Timeout
  /** Último modelUsage acumulado desta chamada (o gasto registra a diferença). */
  uso?: UsoPorModelo
}

/** De quanto em quanto tempo confere o limite enquanto o Claude trabalha. */
const LIMIT_EVERY = 60_000

// "Perguntar só o arriscado" roda no modo default do Claude Code: todo pedido passa pelo
// canUseTool, onde o classificador (permissions.ts) libera o que é seguro.
const SDK_MODE: Record<PermissionMode, 'default' | 'acceptEdits' | 'bypassPermissions'> = {
  'so-arriscado': 'default',
  perguntar: 'default',
  'aceitar-edicoes': 'acceptEdits',
  'liberar-tudo': 'bypassPermissions'
}

const MAX_OUTPUT = 8000

export interface EngineOptions {
  /** Caminho do executável do Claude Code. Vazio = o que vem com o SDK. */
  claudePath?: string
  /** Ambiente para o Claude Code (PATH do shell do usuário etc.). */
  env: Record<string, string | undefined>
  log: (...args: unknown[]) => void
  /** Motivo para não rodar agora (ex.: a conta do perfil não está conectada). */
  blocked?: (conv: StoredConversation) => string | undefined
  /** Texto somado ao prompt de sistema do Claude Code (instruções do perfil, projeto e pastas). */
  systemAppend?: (conv: StoredConversation, project: StoredProject) => string
  /**
   * Primeira mensagem de uma conversa de projeto ainda sem pasta: escolhe as pastas (só nas
   * raízes do perfil) e o título. Devolve caminhos completos.
   */
  chooseFolders?: (conv: StoredConversation, project: StoredProject, text: string) => Promise<{ pastas: string[]; titulo?: string }>
  /** Título gerado pelo Claude para conversas sem pasta (não bloqueia o turno). */
  makeTitle?: (conv: StoredConversation, text: string) => Promise<string | undefined>
  /** As pastas da conversa entram nas pastas do projeto. */
  foldersUsed?: (project: StoredProject, pastas: string[]) => void
  /** Lê o uso da conta (limite de uso por projeto, SPEC seção 8). */
  usage?: UsageReader
  /** Servidor MCP com as ferramentas do app para esta conversa (SPEC seção 9). */
  appServer?: (conv: StoredConversation) => Promise<unknown>
  /** Outros servidores MCP desta conversa (ex.: o Jira no perfil Trabalho). */
  extraMcp?: (conv: StoredConversation) => Record<string, unknown> | undefined
  /** Ferramentas que rodam sem pedir permissão (ex.: leitura do Jira). */
  autoAllow?: (toolName: string) => boolean
  /** A conversa foi encerrada (arquivada): ex.: tirar os lembretes dela. */
  closed?: (conv: StoredConversation) => void
  /** Fim de uma execução de agente automático: o status em que a conversa fica. */
  agentFinished?: (conv: StoredConversation, failure?: string) => Status
  /** Agente nomeado do worker: definição para o Claude Code (SPEC seção 14). */
  agentFor?: (conv: StoredConversation) => { name: string; def: Record<string, unknown> } | undefined
  /** O worker terminou uma resposta: o resultado volta para a conversa principal. */
  workerDone?: (worker: StoredConversation, text: string) => void
  /** O Paulo escreveu direto ao worker: a conversa principal fica sabendo. */
  workerHeard?: (worker: StoredConversation, text: string) => void
  /** O status da conversa mudou (ex.: o worker de um card começou a trabalhar). */
  statusChanged?: (conv: StoredConversation, de: Status, para: Status) => void
  /** Worker de card do Painel: encerrar = juntar na base e arquivar, sem memória (SPEC 17b, 2a). */
  closeCardWorker?: (worker: StoredConversation, choice?: 'apagar' | 'manter') => Promise<{ risks: string[] } | { done: true }>
  /** Conversa principal: o estado do Painel e as novidades dos cards, junto com a mensagem. */
  painelContexto?: (conv: StoredConversation) => string | undefined
  /** Tokens e custo de uma resposta (SPEC seção 17b): só a diferença desde a última. */
  gasto?: (conv: StoredConversation, modelos: UsoPorModelo, tipo?: 'memoria') => void
}

export class Conversations {
  private runs = new Map<string, Run>()
  /** Conversas escolhendo pasta e título antes do primeiro turno. */
  private preparing = new Map<string, Promise<void>>()
  /** Avisos de pasta ocupada, mostrados logo depois da mensagem do Paulo. */
  private notices = new Map<string, string[]>()
  /** Conversas no meio do "Pronto, acabamos". */
  private closing = new Set<string>()
  /** Volta automática das conversas pausadas pelo limite. */
  private resumeTimers = new Map<string, NodeJS.Timeout>()
  /** "Pronto, acabamos" pedido pelo Claude: encerra quando o turno terminar. */
  private closeAfter = new Map<string, 'apagar' | 'manter' | undefined>()

  constructor(
    private store: Store,
    private emit: Emit,
    private opts: EngineOptions
  ) {}

  isRunning(id: string): boolean {
    return this.runs.has(id)
  }

  // ---------- mensagens ----------

  private add(conversationId: string, m: Omit<Message, 'id' | 'at'> & { id?: string }): Message {
    const message: Message = { id: m.id ?? newId(), at: Date.now(), ...m }
    this.store.getMessages(conversationId).push(message)
    this.store.saveMessages(conversationId)
    this.emit({ type: 'message.added', conversationId, message })
    return message
  }

  /** Aviso na conversa sem chamar o Claude (ex.: checagem de agente sem novidade). */
  addNotice(conversationId: string, notice: Omit<Message, 'id' | 'at'> & { id?: string }): Message {
    return this.add(conversationId, notice)
  }

  /** Muda uma mensagem já mostrada (ex.: o aviso de uma execução de agente). */
  patchMessage(conversationId: string, id: string, patch: Partial<Message>): void {
    this.update(conversationId, id, patch)
  }

  private update(conversationId: string, id: string, patch: Partial<Message>): void {
    const list = this.store.getMessages(conversationId)
    const i = list.findIndex((m) => m.id === id)
    if (i < 0) return
    list[i] = { ...list[i], ...patch }
    this.store.saveMessages(conversationId)
    this.emit({ type: 'message.updated', conversationId, message: list[i] })
  }

  private appendDelta(conversationId: string, id: string, text: string): void {
    const m = this.store.getMessages(conversationId).find((x) => x.id === id)
    if (!m) return
    m.text += text
    this.store.saveMessages(conversationId)
    this.emit({ type: 'message.delta', conversationId, messageId: id, text })
  }

  setStatus(conv: StoredConversation, status: Status, pendentes = 0): void {
    const de = conv.status
    conv.status = status
    conv.pendentes = pendentes || undefined
    this.store.save()
    this.emit({ type: 'conversation.status', conversationId: conv.id, status, pendentes: conv.pendentes })
    if (de !== status) this.opts.statusChanged?.(conv, de, status)
  }

  // ---------- enviar ----------

  async send(conversationId: string, text: string, attachmentIds: string[]): Promise<void> {
    const conv = this.store.conversation(conversationId)
    if (!conv) throw new Error('Conversa não encontrada.')
    if (conv.archived) throw new Error('Conversa arquivada.')
    if (this.closing.has(conversationId)) throw new Error('A conversa está sendo encerrada.')
    const project = this.store.project(conv.projectId)
    if (!project) throw new Error('Projeto não encontrado.')

    const attachments = attachmentIds.map((id) => this.readAttachmentMeta(id))
    if (!text.trim() && attachments.length === 0) return

    this.add(conversationId, { role: 'paulo', text, attachments: attachments.length ? attachments : undefined })
    this.flushNotices(conversationId)
    if (conv.parentId && text.trim()) this.opts.workerHeard?.(conv, text)

    const blocked = this.opts.blocked?.(conv)
    if (blocked) {
      this.add(conversationId, { role: 'aviso', text: blocked })
      this.setStatus(conv, 'esperando', 1)
      return
    }

    // Limite de uso do projeto: pausada (ou passou agora), a mensagem espera a pausa acabar.
    const alreadyPaused = !!conv.pausa
    if (alreadyPaused || (!this.runs.has(conv.id) && (await this.pauseIfOver(conv, project)))) {
      conv.filaPausa = [...(conv.filaPausa ?? []), { text, attachmentIds }]
      if (!conv.cwd && conv.autoTitle && conv.filaPausa.length === 1) {
        conv.title = provisionalTitle(text.trim() || attachments[0]?.name || 'Nova conversa')
        this.emit({ type: 'profiles.changed' })
      }
      this.store.save()
      this.emit({ type: 'profiles.changed' })
      if (alreadyPaused)
        this.add(conversationId, { role: 'aviso', text: `Guardei a mensagem. Ela vai quando a pausa acabar (${voltaAsLabel(conv.pausa!.ate)}).` })
      return
    }
    this.dispatch(conv, project, text, attachments)
  }

  /** Manda para o Claude (a mensagem do Paulo já está na conversa). */
  private dispatch(conv: StoredConversation, project: StoredProject, text: string, attachments: Attachment[]): void {
    const conversationId = conv.id
    if (conv.contextoPendente?.length) {
      text = `(Enquanto isso, o Paulo falou direto com os workers:\n${conv.contextoPendente.map((c) => `- ${c}`).join('\n')})\n\n${text}`
      conv.contextoPendente = undefined
      this.store.save()
    }
    const painel = this.opts.painelContexto?.(conv)
    if (painel) text = `${painel}\n\n${text}`
    const userMessage = this.buildUserMessage(text, attachments)
    const first = !conv.cwd && !this.preparing.has(conversationId)
    if (first && conv.autoTitle) {
      conv.title = provisionalTitle(text.trim() || attachments[0]?.name || 'Nova conversa')
      this.store.save()
      this.emit({ type: 'profiles.changed' })
    }
    if (first) {
      // Escolhe pasta e título sem segurar a resposta do HTTP.
      const prep = this.prepare(conv, project, text).finally(() => this.preparing.delete(conversationId))
      this.preparing.set(conversationId, prep)
    }
    const pending = this.preparing.get(conversationId)
    if (pending) {
      // Mensagens que chegam enquanto a primeira escolhe a pasta seguem a mesma fila.
      void pending.then(() => this.deliver(conv, project, userMessage))
      return
    }
    this.deliver(conv, project, userMessage)
  }

  private deliver(conv: StoredConversation, project: StoredProject, userMessage: SDKUserMessage): void {
    const run = this.runs.get(conv.id)
    if (run && !run.queue.isEnded) {
      run.sent++
      run.queue.push(userMessage)
      return
    }
    this.start(conv, project, userMessage)
  }

  /**
   * Define a pasta da conversa (fixa depois disso: a retomada depende dela). Pasta ocupada por
   * outra conversa vira uma cópia isolada (SPEC seção 5), com aviso na conversa.
   */
  assignFolders(conv: StoredConversation, pastas: string[], alwaysCopyFrom?: string | true): void {
    const existing = pastas.filter((p) => existsSync(p))
    const claim = claimFolders({
      owners: (this.store.state.owners ??= {}),
      conversationId: conv.id,
      title: conv.title,
      pastas: existing,
      copiesRoot: this.store.copiesDir(),
      alwaysCopyFrom,
      activeOwner: (id) => {
        const o = this.store.conversation(id)
        return o && !o.archived ? o.title : undefined
      }
    })
    conv.cwd = claim.paths[0] ?? this.store.tempDir(conv.id)
    conv.extraDirs = claim.paths.slice(1)
    if (claim.copies.length) conv.copias = [...(conv.copias ?? []), ...claim.copies]
    if (claim.notices.length) this.notices.set(conv.id, [...(this.notices.get(conv.id) ?? []), ...claim.notices])
    this.store.save()
  }

  private flushNotices(conversationId: string): void {
    const list = this.notices.get(conversationId)
    if (!list) return
    this.notices.delete(conversationId)
    for (const text of list) this.add(conversationId, { role: 'aviso', text })
  }

  // ---------- "Pronto, acabamos" (SPEC seção 6) ----------

  /**
   * Encerra a conversa: confere a segurança, escreve a memória, apaga a cópia isolada e
   * arquiva. Se a cópia tiver trabalho que se perderia e o Paulo ainda não escolheu, devolve
   * os riscos sem mexer em nada.
   *   choice "apagar": apaga a cópia mesmo assim; "manter": encerra e deixa a cópia onde está.
   */
  async close(conversationId: string, choice?: 'apagar' | 'manter'): Promise<{ risks: string[] } | { done: true }> {
    const conv = this.store.conversation(conversationId)
    if (!conv) throw new Error('Conversa não encontrada.')
    if (conv.archived) throw new Error('Esta conversa já foi encerrada.')
    if (this.closing.has(conv.id)) throw new Error('A conversa já está sendo encerrada.')
    if (this.runs.has(conv.id) || this.preparing.has(conv.id))
      throw new Error('O Claude ainda está trabalhando nesta conversa. Interrompa ou espere terminar antes de encerrar.')
    // Worker de card: sem memória; o trabalho é juntado na base do card (SPEC 17b, 2a).
    if (conv.card && this.opts.closeCardWorker) return this.opts.closeCardWorker(conv, choice)
    const project = this.store.project(conv.projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    // Os workers desta conversa são encerrados junto (SPEC seção 14).
    const workers = this.store.state.conversations.filter((w) => w.parentId === conv.id && !w.archived)
    const busy = workers.filter((w) => this.runs.has(w.id))
    if (busy.length)
      throw new Error(`Ainda há workers trabalhando (${busy.map((w) => w.title).join(', ')}). Espere terminarem ou interrompa antes de encerrar.`)

    // 1. Segurança (a cópia da conversa e as dos workers).
    const risks = [...(conv.copias ?? []), ...workers.flatMap((w) => w.copias ?? [])].flatMap(copyRisks)
    if (risks.length && !choice) return { risks }

    this.closing.add(conv.id)
    const before = conv.status
    this.setStatus(conv, 'trabalhando')
    try {
      // 2. Memória (só em projeto de verdade e se o Claude chegou a conversar).
      let summary: string | undefined
      if (!project.fixed && conv.sessionId && conv.cwd && existsSync(conv.cwd)) {
        const blocked = this.opts.blocked?.(conv)
        if (blocked) throw new Error(blocked)
        try {
          summary = await summarize({
            sessionId: conv.sessionId,
            cwd: conv.cwd,
            extraDirs: conv.extraDirs?.filter((d) => existsSync(d)),
            configDir: conv.configDir ? expandHome(conv.configDir) : undefined,
            env: this.opts.env,
            claudePath: this.opts.claudePath,
            onUso: (atual) => this.opts.gasto?.(conv, delta(atual, conv.gastoVisto?.modelos), 'memoria')
          })
        } catch (e) {
          throw new Error(`Não consegui escrever a memória (${e instanceof Error ? e.message : String(e)}). Nada foi apagado; tente de novo.`)
        }
        appendMemory(this.store.dir, project.id, project.name, conv.title, summary)
      }

      // 3. Cópia isolada e branch local já enviada.
      const notes: string[] = []
      if (choice !== 'manter') {
        for (const copy of conv.copias ?? []) {
          const { branchKept } = removeCopy(copy)
          notes.push(
            branchKept
              ? `Cópia de ${basename(copy.original)} apagada; a branch ${copy.branch} ficou no repositório porque tem commits não enviados.`
              : `Cópia de ${basename(copy.original)} apagada, com a branch ${copy.branch}.`
          )
        }
        if (conv.copias?.length) conv.copias = undefined
      } else if (conv.copias?.length) {
        notes.push(`A cópia ficou guardada em ${conv.copias.map((c) => c.path).join(', ')}.`)
      }
      releaseFolders((this.store.state.owners ??= {}), conv.id)
      for (const w of workers) {
        if (choice !== 'manter') {
          for (const copy of w.copias ?? []) {
            const { branchKept } = removeCopy(copy)
            notes.push(
              branchKept
                ? `Cópia do worker "${w.title}" apagada; a branch ${copy.branch} ficou porque tem commits não enviados.`
                : `Cópia do worker "${w.title}" apagada, com a branch ${copy.branch}.`
            )
          }
          w.copias = undefined
        } else if (w.copias?.length) notes.push(`A cópia do worker "${w.title}" ficou em ${w.copias.map((c) => c.path).join(', ')}.`)
        releaseFolders(this.store.state.owners, w.id)
        w.archived = true
        w.closedAt = Date.now()
        w.status = 'concluido'
        this.opts.closed?.(w)
      }

      // 4. Arquiva.
      this.add(conv.id, {
        role: 'aviso',
        text: [
          'Encerrada com "Pronto, acabamos".',
          summary ? 'A memória foi salva no projeto.' : project.fixed ? '' : 'Sem memória: o Claude não chegou a conversar.',
          ...notes
        ]
          .filter(Boolean)
          .join(' '),
        detail: summary,
        detailMarkdown: !!summary
      })
      conv.archived = true
      conv.closedAt = Date.now()
      clearTimeout(this.resumeTimers.get(conv.id))
      this.resumeTimers.delete(conv.id)
      conv.pausa = conv.filaPausa = conv.retomar = conv.ignorarLimiteAte = undefined
      this.opts.closed?.(conv)
      const order = this.store.state.order.conversations[conv.projectId]
      if (order) this.store.state.order.conversations[conv.projectId] = order.filter((id) => id !== conv.id)
      this.setStatus(conv, 'concluido')
      this.emit({ type: 'profiles.changed' })
      return { done: true }
    } catch (e) {
      this.setStatus(conv, before === 'trabalhando' ? 'parado' : before, conv.pendentes)
      throw e
    } finally {
      this.closing.delete(conv.id)
    }
  }

  private async prepare(conv: StoredConversation, project: StoredProject, text: string): Promise<void> {
    const projectFolders = project.pastas.map(expandHome).filter((p) => existsSync(p))
    if (project.fixed || !this.opts.chooseFolders || !text.trim()) {
      this.assignFolders(conv, project.fixed ? [] : projectFolders)
      this.flushNotices(conv.id)
      if (conv.autoTitle && text.trim()) this.retitle(conv, text)
    } else {
      this.setStatus(conv, 'trabalhando')
      let pastas = projectFolders
      let titulo: string | undefined
      try {
        const d = await this.opts.chooseFolders(conv, project, text)
        if (d.pastas.length) pastas = d.pastas
        titulo = d.titulo
      } catch (e) {
        this.opts.log('escolha de pastas falhou', e)
      }
      this.assignFolders(conv, pastas)
      this.flushNotices(conv.id)
      this.opts.foldersUsed?.(project, pastas)
      if (titulo && conv.autoTitle) {
        conv.title = titulo
        conv.autoTitle = false
      }
    }
    this.emit({ type: 'profiles.changed' })
  }

  /** Título pelo Claude, sem segurar o turno. Se o Paulo renomear antes, fica o dele. */
  private retitle(conv: StoredConversation, text: string): void {
    if (!this.opts.makeTitle) {
      conv.autoTitle = false
      return
    }
    void this.opts.makeTitle(conv, text).then((t) => {
      if (!t || !conv.autoTitle) return
      conv.title = t
      conv.autoTitle = false
      this.store.save()
      this.emit({ type: 'profiles.changed' })
    })
  }

  private buildUserMessage(text: string, attachments: Attachment[]): SDKUserMessage {
    const content: Array<Record<string, unknown>> = []
    for (const a of attachments) {
      const data = readFileSync(this.attachmentPath(a)).toString('base64')
      if (a.kind === 'imagem') content.push({ type: 'image', source: { type: 'base64', media_type: a.mime, data } })
      else content.push({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data }, title: a.name })
    }
    if (text.trim()) content.push({ type: 'text', text })
    else content.push({ type: 'text', text: attachments.length > 1 ? 'Veja os anexos.' : 'Veja o anexo.' })
    return {
      type: 'user',
      message: { role: "user", content } as unknown as SDKUserMessage["message"],
      parent_tool_use_id: null
    } as SDKUserMessage
  }

  private start(conv: StoredConversation, project: StoredProject, first: SDKUserMessage): void {
    const queue = new AsyncQueue<SDKUserMessage>()
    queue.push(first)
    const abort = new AbortController()
    const mode = project.permissionMode ?? 'so-arriscado'
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries({ ...this.opts.env })) if (v !== undefined) env[k] = v
    if (conv.configDir) env.CLAUDE_CONFIG_DIR = expandHome(conv.configDir)
    else delete env.CLAUDE_CONFIG_DIR

    const canUseTool: CanUseTool = (toolName, input, options) =>
      this.askPermission(conv, project, toolName, input, options.suggestions, options.signal)

    // Import dinâmico: o SDK é ESM e o motor é empacotado como CommonJS.
    const run: Run = {
      q: undefined as unknown as Query,
      queue,
      abort,
      sent: 1,
      results: 0,
      tools: new Map(),
      pending: new Map(),
      interrupted: false
    }
    this.runs.set(conv.id, run)
    this.setStatus(conv, 'trabalhando')
    run.limitTimer = setInterval(() => void this.checkRunning(conv.id), LIMIT_EVERY)

    void (async () => {
      let failure: string | undefined
      try {
        const { query } = await import('@anthropic-ai/claude-agent-sdk')
        let appServer: unknown
        try {
          appServer = await this.opts.appServer?.(conv)
        } catch (e) {
          this.opts.log('[motor] ferramentas do app indisponíveis', e)
        }
        const agent = conv.agent ? this.opts.agentFor?.(conv) : undefined
        const extra = this.opts.extraMcp?.(conv)
        const mcpServers = appServer || extra ? { ...extra, ...(appServer ? { [APP_SERVER]: appServer } : {}) } : undefined
        run.q = query({
          prompt: queue,
          options: {
            ...(agent ? { agent: agent.name, agents: { [agent.name]: agent.def } as never } : {}),
            cwd: conv.cwd,
            resume: conv.sessionId,
            ...(conv.model ? { model: conv.model } : {}),
            includePartialMessages: true,
            permissionMode: SDK_MODE[mode],
            allowDangerouslySkipPermissions: mode === 'liberar-tudo',
            canUseTool,
            // Perguntas interativas do Claude ainda não têm tela no app.
            disallowedTools: ['AskUserQuestion'],
            settingSources: ['user', 'project', 'local'],
            additionalDirectories: conv.extraDirs?.length ? conv.extraDirs : undefined,
            mcpServers: mcpServers as never,
            systemPrompt: { type: 'preset', preset: 'claude_code', append: this.opts.systemAppend?.(conv, project) || undefined },
            env,
            abortController: abort,
            pathToClaudeCodeExecutable: this.opts.claudePath || undefined,
            stderr: (d: string) => this.opts.log(`[claude ${conv.id}]`, d.trimEnd())
          }
        })
        for await (const m of run.q) this.handle(conv, run, m)
      } catch (err) {
        if (!run.interrupted) failure = err instanceof Error ? err.message : String(err)
        this.opts.log('[motor] turno terminou com erro', conv.id, failure)
      } finally {
        this.finish(conv, run, failure)
      }
    })()
  }

  private finish(conv: StoredConversation, run: Run, failure?: string): void {
    clearInterval(run.limitTimer)
    if (run.streamingId) this.update(conv.id, run.streamingId, { streaming: false })
    for (const [requestId, p] of run.pending) {
      this.update(conv.id, p.messageId, { permission: { requestId, tool: p.toolName, state: 'cancelado' } })
      p.resolve({ behavior: 'deny', message: 'Cancelado.' })
    }
    for (const id of run.tools.values()) {
      const m = this.store.getMessages(conv.id).find((x) => x.id === id)
      if (m?.tool && !m.tool.done) this.update(conv.id, id, { tool: { ...m.tool, done: true } })
    }
    if (failure) this.add(conv.id, { role: 'aviso', text: 'O Claude Code parou com um erro.', detail: failure })
    // Uma mensagem chegou logo depois do fim e já abriu outro turno: ele cuida do status.
    if (this.runs.get(conv.id) !== run) return
    this.runs.delete(conv.id)
    if (run.pausing && conv.pausa) {
      // Parou pelo limite: a pausa já foi avisada; ao voltar, continua de onde parou.
      conv.retomar = true
      this.setStatus(conv, 'pausado')
      return
    }
    if (run.interrupted) {
      this.add(conv.id, { role: 'aviso', text: 'Resposta interrompida.' })
      this.setStatus(conv, 'parado')
    } else if ((conv.parentId || conv.card) && !failure) {
      // Worker: terminou a resposta; o resultado volta sozinho para a conversa principal.
      const last = [...this.store.getMessages(conv.id)].reverse().find((m) => m.role === 'claude' && m.text.trim())
      conv.resultado = last?.text.trim()
      this.setStatus(conv, 'concluido')
      if (conv.resultado) this.opts.workerDone?.(conv, conv.resultado)
    } else {
      // Execução de agente automático: só espera o Paulo se ele avisou de algo (ou deu erro).
      const s = conv.automatico?.atual ? this.opts.agentFinished?.(conv, failure) : undefined
      if (s) this.setStatus(conv, s, s === 'esperando' ? 1 : 0)
      else this.setStatus(conv, 'esperando', 1)
    }
    if (this.closeAfter.has(conv.id)) {
      const choice = this.closeAfter.get(conv.id)
      this.closeAfter.delete(conv.id)
      if (!run.interrupted)
        setTimeout(() => {
          this.close(conv.id, choice)
            .then((r) => {
              if ('risks' in r) this.add(conv.id, { role: 'aviso', text: `Não encerrei: ${r.risks.join(' ')}` })
            })
            .catch((e) => this.add(conv.id, { role: 'aviso', text: 'Não consegui encerrar a conversa.', detail: e instanceof Error ? e.message : String(e) }))
        }, 300)
    }
  }

  /**
   * Arquiva sem escrever memória (worker de card do Painel): solta as pastas e avisa. As cópias
   * são de quem chama (já juntadas na base ou guardadas).
   */
  archiveQuiet(conversationId: string, aviso: string): void {
    const conv = this.store.conversation(conversationId)
    if (!conv || conv.archived) return
    if (this.runs.has(conv.id) || this.preparing.has(conv.id)) throw new Error(`O worker "${conv.title}" ainda está trabalhando. Espere terminar ou interrompa.`)
    this.add(conv.id, { role: 'aviso', text: aviso })
    releaseFolders((this.store.state.owners ??= {}), conv.id)
    conv.archived = true
    conv.closedAt = Date.now()
    clearTimeout(this.resumeTimers.get(conv.id))
    this.resumeTimers.delete(conv.id)
    conv.pausa = conv.filaPausa = conv.retomar = conv.ignorarLimiteAte = undefined
    this.opts.closed?.(conv)
    this.setStatus(conv, 'concluido')
    this.emit({ type: 'profiles.changed' })
  }

  /** O worker está no meio de uma resposta (ou se preparando)? */
  isBusy(conversationId: string): boolean {
    return this.runs.has(conversationId) || this.preparing.has(conversationId)
  }

  /** O Claude pediu "pronto, acabamos": encerra quando o turno terminar (ou devolve os riscos). */
  requestClose(conversationId: string, choice?: 'apagar' | 'manter'): { risks: string[] } | { agendado: true } {
    const conv = this.store.conversation(conversationId)
    if (!conv || conv.archived) throw new Error('Esta conversa já foi encerrada.')
    // Worker de card: a cópia é juntada na base, não apagada (o fechamento cuida disso).
    const risks = conv.card ? [] : (conv.copias ?? []).flatMap(copyRisks)
    if (risks.length && !choice) return { risks }
    this.closeAfter.set(conversationId, choice)
    return { agendado: true }
  }

  /**
   * Lembrete que tocou (SPEC seção 10): acorda a conversa e manda o pedido para o Claude.
   * Pausada pelo limite: o pedido espera a pausa acabar.
   */
  async wake(conversationId: string, aviso: string, prompt: string): Promise<void> {
    return this.post(conversationId, { role: 'aviso', text: aviso, lembrete: true }, prompt)
  }

  /**
   * Mensagem que não vem do Paulo (lembrete, resultado de worker, pedido da conversa principal):
   * mostra o aviso na conversa e manda o texto para o Claude.
   */
  async post(conversationId: string, notice: Omit<Message, 'id' | 'at'> & { id?: string }, prompt: string): Promise<void> {
    const conv = this.store.conversation(conversationId)
    if (!conv || conv.archived) throw new Error('Conversa encerrada.')
    const project = this.store.project(conv.projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    this.add(conv.id, notice)
    this.flushNotices(conv.id)
    const blocked = this.opts.blocked?.(conv)
    if (blocked) {
      this.add(conv.id, { role: 'aviso', text: blocked })
      this.setStatus(conv, 'esperando', 1)
      return
    }
    if (conv.pausa || (!this.runs.has(conv.id) && (await this.pauseIfOver(conv, project)))) {
      conv.filaPausa = [...(conv.filaPausa ?? []), { text: prompt, attachmentIds: [] }]
      this.store.save()
      this.emit({ type: 'profiles.changed' })
      return
    }
    this.dispatch(conv, project, prompt, [])
  }

  private handle(conv: StoredConversation, run: Run, m: SDKMessage): void {
    switch (m.type) {
      case 'system':
        if (m.subtype === 'init' && m.session_id && conv.sessionId !== m.session_id) {
          conv.sessionId = m.session_id
          this.store.save()
        }
        // Fim de verdade do turno: o Claude Code pode responder várias mensagens da fila numa
        // resposta só (menos "result" do que mensagens enviadas). Sem isto, a fila nunca fecha.
        if (m.subtype === 'session_state_changed' && (m as { state?: string }).state === 'idle' && run.results > 0)
          run.queue.end()
        return
      case 'stream_event': {
        if (m.parent_tool_use_id) return // agentes internos: só o resultado final aparece
        const ev = m.event as { type: string; content_block?: { type: string }; delta?: { type: string; text?: string } }
        if (ev.type === 'content_block_start' && ev.content_block?.type === 'text') {
          if (run.streamingId) this.update(conv.id, run.streamingId, { streaming: false })
          run.streamingId = this.add(conv.id, { role: 'claude', text: '', streaming: true }).id
        } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && ev.delta.text) {
          if (!run.streamingId) run.streamingId = this.add(conv.id, { role: 'claude', text: '', streaming: true }).id
          this.appendDelta(conv.id, run.streamingId!, ev.delta.text)
        }
        return
      }
      case 'assistant': {
        if (m.parent_tool_use_id) return
        for (const block of m.message.content as unknown as Array<Record<string, unknown>>) {
          if (block.type === 'text') {
            const text = String(block.text ?? '')
            if (run.streamingId) {
              this.update(conv.id, run.streamingId, { text, streaming: false })
              run.streamingId = undefined
            } else if (text.trim()) this.add(conv.id, { role: 'claude', text })
          } else if (block.type === 'tool_use') {
            const name = String(block.name)
            const input = (block.input ?? {}) as Record<string, unknown>
            const msg = this.add(conv.id, {
              role: 'atividade',
              text: summarizeTool(name, input, conv.cwd ?? ''),
              tool: { name, input: toolInputText(name, input) }
            })
            run.tools.set(String(block.id), msg.id!)
          }
        }
        return
      }
      case 'user': {
        if (m.parent_tool_use_id) return
        const content = m.message.content
        if (!Array.isArray(content)) return
        for (const block of content as unknown as Array<Record<string, unknown>>) {
          if (block.type !== 'tool_result') continue
          const id = run.tools.get(String(block.tool_use_id))
          if (!id) continue
          const msg = this.store.getMessages(conv.id).find((x) => x.id === id)
          if (!msg?.tool) continue
          let output = toolResultText(block.content)
          if (output.length > MAX_OUTPUT) output = `${output.slice(0, MAX_OUTPUT)}\n…`
          this.update(conv.id, id, { tool: { ...msg.tool, output, isError: block.is_error === true, done: true } })
        }
        return
      }
      case 'rate_limit_event':
        // O uso da conta mudou: confere o limite do projeto já.
        void this.checkRunning(conv.id, 0)
        return
      case 'result': {
        run.results++
        if (m.session_id && conv.sessionId !== m.session_id) {
          conv.sessionId = m.session_id
          this.store.save()
        }
        this.registrarGasto(conv, run, m.session_id, (m as { modelUsage?: unknown }).modelUsage)
        if (m.subtype !== 'success' && !run.interrupted) {
          const errors = 'errors' in m && Array.isArray(m.errors) ? m.errors.join('\n') : m.subtype
          this.add(conv.id, { role: 'aviso', text: 'O turno terminou com erro.', detail: errors })
        } else if (m.subtype === 'success' && m.is_error && m.result) {
          this.add(conv.id, { role: 'aviso', text: m.result })
        }
        if (run.results >= run.sent) run.queue.end()
        return
      }
      default:
        return
    }
  }

  /**
   * O modelUsage vem acumulado na chamada (e, numa sessão retomada, já com os turnos anteriores):
   * a base é a última leitura desta chamada ou, na primeira, a última da mesma sessão.
   */
  private registrarGasto(conv: StoredConversation, run: Run, sessionId: string | undefined, modelUsage: unknown): void {
    const atual = fromModelUsage(modelUsage)
    if (!Object.keys(atual).length) return
    const visto = conv.gastoVisto
    const base = run.uso ?? (visto && sessionId && visto.sessionId === sessionId ? visto.modelos : undefined)
    run.uso = atual
    if (sessionId) {
      conv.gastoVisto = { sessionId, modelos: atual }
      this.store.save()
    }
    try {
      this.opts.gasto?.(conv, delta(atual, base))
    } catch {
      // gasto é informativo
    }
  }

  // ---------- permissões ----------

  private askPermission(
    conv: StoredConversation,
    project: StoredProject,
    toolName: string,
    input: Record<string, unknown>,
    suggestions: PermissionUpdate[] | undefined,
    signal: AbortSignal
  ): Promise<PermissionResult> {
    // Ferramentas do próprio app (lembretes, renomear, memória…): só mexem no app.
    if (toolName.startsWith(APP_TOOL_PREFIX)) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    if (this.opts.autoAllow?.(toolName)) return Promise.resolve({ behavior: 'allow', updatedInput: input })
    const fresh = this.store.project(project.id) ?? project
    if (allowedByRules(fresh.alwaysAllow, toolName, input))
      return Promise.resolve({ behavior: 'allow', updatedInput: input })
    if (
      (fresh.permissionMode ?? 'so-arriscado') === 'so-arriscado' &&
      conv.cwd &&
      classify(toolName, input, {
        cwd: conv.cwd,
        extraDirs: conv.extraDirs,
        readDirs: (this.store.profile(conv.profileId)?.roots ?? []).map(expandHome)
      }) === 'permitir'
    )
      return Promise.resolve({ behavior: 'allow', updatedInput: input })

    const run = this.runs.get(conv.id)
    if (!run) return Promise.resolve({ behavior: 'deny', message: 'Conversa parada.' })

    const requestId = newId()
    const { text, detail } = permissionTitle(toolName, input, conv.cwd ?? '')
    if (run.streamingId) {
      this.update(conv.id, run.streamingId, { streaming: false })
      run.streamingId = undefined
    }
    const msg = this.add(conv.id, {
      role: 'permissao',
      text,
      detail,
      permission: { requestId, tool: toolName, state: 'pendente' }
    })
    return new Promise<PermissionResult>((resolve) => {
      run.pending.set(requestId, { messageId: msg.id!, toolName, input, suggestions, resolve })
      this.setStatus(conv, 'esperando', run.pending.size)
      signal.addEventListener('abort', () => {
        if (!run.pending.has(requestId)) return
        run.pending.delete(requestId)
        this.update(conv.id, msg.id!, { permission: { requestId, tool: toolName, state: 'cancelado' } })
        resolve({ behavior: 'deny', message: 'Cancelado.' })
      })
    })
  }

  answerPermission(conversationId: string, requestId: string, decision: PermissionDecision): void {
    const conv = this.store.conversation(conversationId)
    const run = this.runs.get(conversationId)
    const p = run?.pending.get(requestId)
    if (!conv || !run || !p) throw new Error('Este pedido de permissão não está mais aberto.')
    run.pending.delete(requestId)

    if (decision === 'permitir-sempre') {
      const project = this.store.project(conv.projectId)
      if (project) {
        project.alwaysAllow = mergeRules(project.alwaysAllow, this.rulesFor(p))
        this.store.save()
      }
    }
    const state = decision === 'negar' ? 'negado' : decision === 'permitir' ? 'permitido' : 'permitido-sempre'
    this.update(conversationId, p.messageId, { permission: { requestId, tool: p.toolName, state } })
    p.resolve(
      decision === 'negar'
        ? { behavior: 'deny', message: 'O Paulo negou este pedido. Pergunte como ele prefere seguir.' }
        : { behavior: 'allow', updatedInput: p.input }
    )
    if (run.pending.size) this.setStatus(conv, 'esperando', run.pending.size)
    else this.setStatus(conv, 'trabalhando')
  }

  /** "Permitir sempre": ferramenta inteira, ou para Bash um prefixo por comando simples. */
  private rulesFor(p: PendingPermission): AllowRule[] {
    if (p.toolName !== 'Bash') return [{ tool: p.toolName }]
    return rulesForCommand(String(p.input.command ?? ''))
  }

  // ---------- interromper e visto ----------

  /** Troca o modelo; com o Claude trabalhando, vale já na próxima chamada desta resposta. */
  async setModel(conversationId: string, model: string | undefined): Promise<void> {
    const conv = this.store.conversation(conversationId)
    if (!conv) return
    conv.model = model || undefined
    this.store.save()
    const run = this.runs.get(conversationId)
    if (run?.q) {
      try {
        await run.q.setModel(model || undefined)
      } catch (e) {
        this.opts.log('[motor] não consegui trocar o modelo no meio da resposta', e)
      }
    }
  }

  async interrupt(conversationId: string, pausing = false): Promise<void> {
    const run = this.runs.get(conversationId)
    if (!run) return
    run.interrupted = true
    run.pausing = pausing
    for (const [requestId, p] of run.pending) {
      this.update(conversationId, p.messageId, { permission: { requestId, tool: p.toolName, state: 'cancelado' } })
      p.resolve({ behavior: 'deny', message: pausing ? 'Pausado pelo limite de uso do projeto.' : 'Interrompido pelo Paulo.', interrupt: true })
    }
    run.pending.clear()
    run.queue.end()
    try {
      await Promise.race([run.q?.interrupt(), new Promise((r) => setTimeout(r, 3000))])
    } catch {
      /* segue para o abort */
    }
    setTimeout(() => {
      if (this.runs.get(conversationId) === run) run.abort.abort()
    }, 4000)
  }

  markSeen(conversationId: string): void {
    const conv = this.store.conversation(conversationId)
    if (!conv || conv.status !== 'esperando') return
    const run = this.runs.get(conversationId)
    if (run?.pending.size) return // pedido de permissão continua esperando
    this.setStatus(conv, run ? 'trabalhando' : 'parado')
  }

  stopAll(): void {
    for (const t of this.resumeTimers.values()) clearTimeout(t)
    for (const run of this.runs.values()) {
      clearInterval(run.limitTimer)
      run.interrupted = true
      run.abort.abort()
    }
  }

  // ---------- limite de uso (SPEC seção 8) ----------

  /** Confere o limite do projeto agora (sem pausar). */
  private async limitCheck(conv: StoredConversation, project: StoredProject, maxAge = 60_000): Promise<LimitCheck> {
    if (!project.limite || !this.opts.usage) return { passou: false }
    if (conv.ignorarLimiteAte && Date.now() < conv.ignorarLimiteAte) return { passou: false }
    const run = this.runs.get(conv.id)
    const usage = await this.opts.usage.get(conv.configDir ? expandHome(conv.configDir) : '', maxAge, run?.q)
    return overLimit(project.limite, usage)
  }

  /** Antes de começar um turno: se o projeto passou do limite, pausa. */
  private async pauseIfOver(conv: StoredConversation, project: StoredProject): Promise<boolean> {
    const check = await this.limitCheck(conv, project)
    if (!check.passou) return false
    this.pause(conv, check)
    return true
  }

  /** Enquanto o Claude trabalha: passou do limite, para no meio e pausa. */
  private async checkRunning(conversationId: string, maxAge = 60_000): Promise<void> {
    const conv = this.store.conversation(conversationId)
    const run = this.runs.get(conversationId)
    if (!conv || !run || run.interrupted) return
    const project = this.store.project(conv.projectId)
    if (!project?.limite) return
    try {
      const check = await this.limitCheck(conv, project, maxAge)
      if (!check.passou || this.runs.get(conversationId) !== run || run.interrupted) return
      this.pause(conv, check)
      await this.interrupt(conversationId, true)
    } catch (e) {
      this.opts.log('[uso] falha ao conferir o limite', conversationId, e)
    }
  }

  private pause(conv: StoredConversation, check: Extract<LimitCheck, { passou: true }>): void {
    const was = conv.pausa
    conv.pausa = { ate: check.ate, motivo: check.motivo }
    this.store.save()
    if (!was || was.motivo !== check.motivo)
      this.add(conv.id, {
        role: 'aviso',
        text: `Pausei: ${check.motivo}. Volto sozinho ${voltaAsLabel(check.ate).replace(/^(\d)/, 'às $1')}, quando a janela renovar.`
      })
    if (!this.runs.has(conv.id)) this.setStatus(conv, 'pausado')
    this.emit({ type: 'profiles.changed' })
    this.scheduleResume(conv)
  }

  private scheduleResume(conv: StoredConversation): void {
    clearTimeout(this.resumeTimers.get(conv.id))
    if (!conv.pausa) return
    // Uns segundos depois da renovação; setTimeout aceita no máximo ~24 dias.
    const wait = Math.min(Math.max(conv.pausa.ate - Date.now() + 30_000, 1000), 2 ** 31 - 1)
    this.resumeTimers.set(
      conv.id,
      setTimeout(() => void this.tryResume(conv.id), wait)
    )
  }

  /** Hora da renovação: confere de novo e volta (ou continua pausada até a próxima). */
  private async tryResume(conversationId: string): Promise<void> {
    this.resumeTimers.delete(conversationId)
    const conv = this.store.conversation(conversationId)
    if (!conv?.pausa || conv.archived) return
    const project = this.store.project(conv.projectId)
    if (!project) return
    try {
      const check = await this.limitCheck(conv, project, 0)
      if (check.passou) {
        this.pause(conv, check)
        return
      }
    } catch (e) {
      this.opts.log('[uso] falha ao conferir a renovação', conversationId, e)
    }
    this.resume(conv, project, 'A janela renovou. Voltando ao trabalho.')
  }

  /** "Continuar mesmo assim": ignora o limite até a janela renovar. */
  continueAnyway(conversationId: string): void {
    const conv = this.store.conversation(conversationId)
    if (!conv) throw new Error('Conversa não encontrada.')
    if (!conv.pausa) return
    const project = this.store.project(conv.projectId)
    if (!project) throw new Error('Projeto não encontrado.')
    conv.ignorarLimiteAte = conv.pausa.ate
    this.resume(conv, project, `Continuando mesmo assim. O limite do projeto volta a valer ${voltaAsLabel(conv.pausa.ate).replace(/^(\d)/, 'às $1')}.`)
  }

  private resume(conv: StoredConversation, project: StoredProject, aviso: string): void {
    clearTimeout(this.resumeTimers.get(conv.id))
    this.resumeTimers.delete(conv.id)
    const fila = conv.filaPausa ?? []
    const retomar = conv.retomar
    conv.pausa = undefined
    conv.filaPausa = undefined
    conv.retomar = undefined
    this.add(conv.id, { role: 'aviso', text: aviso })
    this.setStatus(conv, 'parado')
    this.emit({ type: 'profiles.changed' })
    if (retomar && !fila.length) {
      this.dispatch(conv, project, 'Fomos pausados pelo limite de uso do projeto e a pausa acabou. Continue de onde parou.', [])
      return
    }
    for (const m of fila) {
      let attachments: Attachment[] = []
      try {
        attachments = m.attachmentIds.map((id) => this.readAttachmentMeta(id))
      } catch {
        /* anexo sumiu: manda só o texto */
      }
      const text = retomar && m === fila[0] ? `(Fomos pausados pelo limite de uso; continue de onde parou se ainda fizer sentido.)\n\n${m.text}` : m.text
      this.dispatch(conv, project, text, attachments)
    }
  }

  /** Ao abrir o app: as conversas pausadas voltam a esperar a renovação. */
  restorePauses(): void {
    for (const conv of this.store.state.conversations) {
      if (!conv.pausa || conv.archived) continue
      if (conv.status !== 'pausado') this.setStatus(conv, 'pausado')
      this.scheduleResume(conv)
    }
  }

  // ---------- anexos ----------

  attachmentPath(a: Attachment): string {
    const ext = a.kind === 'pdf' ? 'pdf' : (a.mime.split('/')[1] ?? 'bin')
    return join(this.store.attachmentsDir(), `${a.id}.${ext}`)
  }

  readAttachmentMeta(id: string): Attachment {
    if (!/^[a-z0-9-]+$/i.test(id)) throw new Error('Anexo inválido.')
    const file = join(this.store.attachmentsDir(), `${id}.json`)
    if (!existsSync(file)) throw new Error('Anexo não encontrado.')
    return JSON.parse(readFileSync(file, 'utf8')) as Attachment
  }
}

export const folderLabel = (cwd: string | undefined, tempRoot: string): string | undefined =>
  cwd && !cwd.startsWith(tempRoot) ? basename(cwd) : undefined
