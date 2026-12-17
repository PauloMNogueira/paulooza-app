// Motor do Paulooza: serviço local (HTTP + WebSocket) que roda as conversas com o Claude Code.
// O app inicia este processo (Electron em modo Node) e passa:
//   PAULOOZA_TOKEN     token local gerado na inicialização (obrigatório)
//   PAULOOZA_DATA_DIR  pasta de dados do app
//   PAULOOZA_PORT      porta (0 = qualquer livre)
//   PAULOOZA_CLAUDE    caminho do Claude Code (opcional; padrão: o que vem com o SDK)
// Só escuta em 127.0.0.1. Ao ficar pronto, escreve na saída: PAULOOZA_ENGINE_READY {"port":N}
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { createReadStream, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, isAbsolute, join, relative, resolve as resolvePath } from 'node:path'
import { homedir } from 'node:os'
import { WebSocketServer, type WebSocket } from 'ws'
import type {
  Attachment,
  Conversation,
  EngineEvent,
  JiraBoard,
  JiraStatus,
  Painel,
  PermissionDecision,
  PermissionMode,
  Profile,
  ProfileSettings,
  Project,
  ProjectSettings,
  SidebarOrder,
  StartResult,
  Status,
  Worker
} from '../renderer/src/api/types'
import { Store, newId, type StoredConversation, type StoredProfile, type StoredProject } from './store'
import { Conversations, folderLabel } from './runner'
import { Accounts, bundledClaudePath } from './accounts'
import { collapseHome, expandHome, insideRoots } from './paths'
import { Placer, provisionalTitle } from './placer'
import { appendMemory, memoryForPrompt, memoryPath, readMemory } from './memory'
import { createAppServer, type AppActions } from './app-tools'
import { findAgent, listAgents, type AgentInfo } from './agents'
import {
  anotarNovidade,
  buildPainel,
  COLUNA_NOME,
  COLUNAS,
  converterColunas,
  novidadesDesde,
  emptyPainel as emptyPainelData,
  limparResumo,
  limparTitulo,
  moverTarefa,
  normalizarOrdem,
  preencherAssuntos,
  parseColuna,
  type Coluna,
  type PainelData,
  type Tarefa,
  type WorkerInfo
} from './painel'
import {
  acharEtapa,
  aprovar,
  etapaDasTasks,
  etapasPadrao,
  lerTasks,
  limparEtapas,
  mapearCaminho,
  origemDaTask,
  promptDeConflito,
  promptDoCard,
  resumoDoPainel,
  secaoTasks,
  tasksNovas,
  type Etapa,
  type TaskDaSpec
} from './painel-fluxo'
import { commitsAhead, deleteMergedBranch, mergeCopy, removeCopy } from './folders'
import { AJUDA_COMANDOS, acharCard, colunaPorFato, comFatos, fatosDoCard, lerComando, type Comando } from './painel-eventos'
import { execFile } from 'node:child_process'
import { ReminderClock, describe as describeReminder, parseReminderInput, whenLabel, type Reminder } from './reminders'
import { UsageReader, cleanLimit, voltaAsLabel } from './usage'
import { GastoLog, resumir, type GastoTipo, type UsoPorModelo } from './gasto'
import { ArquivoErro, lerArquivo as lerArquivoEditor, listarMarkdown, resolverCaminho, salvarArquivo } from './arquivos'
import { AtlassianMcp, KEYCHAIN_SERVICE, NeedsLoginError, type JiraTools } from './jira-mcp'
import { FakeJiraTools } from './jira-fake'
import { KeychainSecret } from './keychain'
import { JiraService, type JiraSite } from './jira-service'
import { JIRA_SERVER, handleJiraMcp, isJiraReadTool } from './jira-proxy'
import { ClaudeCli, macClaudeDir, processRunner } from './claude-cli'
import { ClaudeConfigService, type ProfileCtx } from './claude-config'
import { TeamRepo, legacyTeamRepo, parseTeamRepo } from './claude-team'
import { Terminals } from './terminals'
import { ModelCatalog, matchModel, modelLabel } from './models'
import { checagemProblem, comparar, fotografar, limparChecagem, promptChecagem, type Checagem, type Foto } from './checagem'
import { MAX_MEMORIA, agendaProblem, describeAgenda, emSilencio, nextRun, runPrompt, whenShort, type Agenda } from './agentes'
import type { AgenteInput, Silencio } from '../renderer/src/api/types'
import type { ClaudeDestino, NewClaudeItem } from '../renderer/src/api/types'

const TOKEN = process.env.PAULOOZA_TOKEN ?? ''
const DATA_DIR = process.env.PAULOOZA_DATA_DIR ?? ''
const PORT = Number(process.env.PAULOOZA_PORT ?? 0)
const MAX_UPLOAD = 30 * 1024 * 1024
const MIME_OK: Record<string, Attachment['kind']> = {
  'image/png': 'imagem',
  'image/jpeg': 'imagem',
  'image/gif': 'imagem',
  'image/webp': 'imagem',
  'application/pdf': 'pdf'
}
const MODES: PermissionMode[] = ['so-arriscado', 'perguntar', 'aceitar-edicoes', 'liberar-tudo']

const log = (...args: unknown[]): void => console.error('[motor]', ...args)

if (!TOKEN || !DATA_DIR) {
  log('faltam PAULOOZA_TOKEN e PAULOOZA_DATA_DIR')
  process.exit(2)
}

const store = new Store(DATA_DIR)
const sockets = new Set<WebSocket>()
const emit = (ev: EngineEvent): void => {
  const data = JSON.stringify(ev)
  for (const ws of sockets) if (ws.readyState === ws.OPEN) ws.send(data)
}

const env: Record<string, string | undefined> = { ...process.env }
for (const k of Object.keys(env)) if (k.startsWith('PAULOOZA_') || k === 'ELECTRON_RUN_AS_NODE') delete env[k]
if (process.env.PAULOOZA_SHELL_PATH) env.PATH = process.env.PAULOOZA_SHELL_PATH

const terminals = new Terminals({ env, log })
const models = new ModelCatalog({ claudePath: process.env.PAULOOZA_CLAUDE || bundledClaudePath(), env, log })
const convConfigDir = (c: StoredConversation): string => (c.configDir ? expandHome(c.configDir) : '')

/** Pasta do terminal: onde a conversa roda (ou a cópia isolada); sem pasta ainda, a do projeto ou a raiz do perfil. */
function terminalCwd(conv: StoredConversation): string {
  const project = store.project(conv.projectId)
  const candidates = [conv.cwd, project?.pastas[0], store.profile(conv.profileId)?.roots[0]]
  for (const c of candidates) {
    const p = c ? expandHome(c) : undefined
    if (p && existsSync(p)) return p
  }
  return homedir()
}

const accounts = new Accounts(store, {
  claudePath: process.env.PAULOOZA_CLAUDE || bundledClaudePath() || 'claude',
  env,
  log,
  changed: () => emit({ type: 'profiles.changed' })
})

const usage = new UsageReader({
  claudePath: process.env.PAULOOZA_CLAUDE || bundledClaudePath(),
  env,
  log
})

const gastoLog = new GastoLog(join(store.dir, 'gasto'))

/** Registra o gasto de uma resposta (SPEC seção 17b). */
function registrarGasto(profileId: string, tipo: GastoTipo, modelos: UsoPorModelo, conv?: StoredConversation): void {
  gastoLog.add({ at: Date.now(), profileId, projectId: conv?.projectId, conversationId: conv?.id, titulo: conv?.title, tipo, modelos })
}

const conversations = new Conversations(store, emit, {
  gasto: (conv, modelos, tipo) =>
    registrarGasto(conv.profileId, tipo ?? (conv.automatico ? 'agente' : conv.parentId || conv.card ? 'worker' : 'conversa'), modelos, conv),
  claudePath: process.env.PAULOOZA_CLAUDE,
  env,
  log,
  usage,
  appServer: (conv) => createAppServer(appActions(conv.id)),
  agentFor: (conv) => {
    const a = conv.agent ? findAgent(agentsFor(conv), conv.agent) : undefined
    if (!a) return undefined
    return {
      name: a.name,
      // O modelo escolhido na conversa (que já nasce com o do agente) vale mais que o do arquivo.
      def: { description: a.description || a.name, prompt: a.prompt, ...(a.tools ? { tools: a.tools } : {}), ...(a.model && !conv.model ? { model: a.model } : {}) }
    }
  },
  workerDone: (w, text) => workerDone(w, text),
  extraMcp: (conv) => jiraMcpFor(conv),
  autoAllow: (toolName) => isJiraReadTool(toolName),
  workerHeard: (w, text) => workerHeard(w, text),
  statusChanged: (c, de, para) => cardStatusChanged(c, de, para),
  closeCardWorker: (w, choice) => fecharWorkerDoCard(w, choice),
  painelContexto: (conv) => painelContexto(conv),
  agentFinished: (conv, failure) => agenteTerminou(conv, failure),
  closed: (conv) => {
    terminals.kill(conv.id)
    if (!reminders().some((r) => r.conversationId === conv.id)) return
    store.state.lembretes = reminders().filter((r) => r.conversationId !== conv.id)
    store.save()
    clock.schedule(removeReminder)
  },
  blocked: (conv) => {
    const profile = store.profile(conv.profileId)
    if (!profile || (conv.configDir ?? '') !== accounts.configDirFor(profile)) return undefined
    if (accounts.isConnected(profile) !== false) return undefined
    return `A conta do Claude do perfil ${profile.name} não está conectada. Abra o perfil (clique no nome dele, no topo da lateral) e conecte a conta.`
  },
  systemAppend: (conv, project) => systemAppend(conv, project),
  chooseFolders: (conv, project, text) => {
    const profile = requireProfile(conv.profileId)
    return placer.forProject(profile, conv.configDir ?? '', project, text)
  },
  makeTitle: (conv, text) => placer.title(conv.configDir ?? '', text),
  foldersUsed: (project, pastas) => addFolders(project, pastas)
})

const placer = new Placer(store, {
  claudePath: process.env.PAULOOZA_CLAUDE,
  env,
  log,
  scratchDir: store.tempDir('_decisoes'),
  onUso: (configDir, modelos) => {
    const profile = store.state.profiles.find((p) => accounts.configDirFor(p) === configDir)
    if (profile) registrarGasto(profile.id, 'triagem', modelos)
  }
})

/** As pastas que uma conversa usou passam a ser do projeto (só as de dentro das raízes). */
function addFolders(project: StoredProject, pastas: string[]): void {
  if (project.fixed) return
  const roots = store.profile(project.profileId)?.roots ?? []
  let changed = false
  for (const full of pastas) {
    if (full.startsWith(tempRoot) || !insideRoots(full, roots)) continue
    const short = collapseHome(full)
    if (!project.pastas.includes(short)) {
      project.pastas.push(short)
      changed = true
    }
  }
  if (changed) store.save()
}

for (const p of store.state.profiles) void accounts.refresh(p)

// ---------- lembretes (SPEC seção 10) e ferramentas do app (seção 9) ----------

const reminders = (): Reminder[] => (store.state.lembretes ??= [])
const removeReminder = (id: string): void => {
  store.state.lembretes = reminders().filter((r) => r.id !== id)
  store.save()
  emit({ type: 'profiles.changed' })
}
const hhmm = (ts: number): string => {
  const d = new Date(ts)
  return `${d.getHours()}h${d.getMinutes() ? String(d.getMinutes()).padStart(2, '0') : ''}`
}
const clock = new ReminderClock({
  list: reminders,
  save: () => {
    store.save()
    emit({ type: 'profiles.changed' })
  },
  fire: (r, previsto, atrasado) => {
    const conv = store.conversation(r.conversationId)
    if (!conv || conv.archived) {
      removeReminder(r.id)
      return
    }
    const late = atrasado ? ` (era para ${hhmm(previsto)}; o app estava fechado)` : ''
    const repeat = r.aCadaMin && reminders().some((x) => x.id === r.id) ? ` Próximo: ${whenLabel(r.quando)}.` : ''
    conversations
      .wake(
        conv.id,
        `Lembrete das ${hhmm(previsto)}${late}: ${r.pedido}${repeat}`,
        `[Lembrete do Paulooza] O lembrete que você criou nesta conversa tocou agora (${new Date().toLocaleString('pt-BR')})${late}.\n` +
          `Pedido: ${r.pedido}\nFaça o que foi pedido e conte ao Paulo o resultado, curto.`
      )
      .catch((e) => log('[lembrete] não consegui acordar a conversa', conv.id, e))
  }
})

function appActions(conversationId: string): AppActions {
  const conv = (): StoredConversation => requireConversation(conversationId)
  const project = (): StoredProject => requireProject(conv().projectId)
  const mine = (): Reminder[] => reminders().filter((r) => r.conversationId === conversationId)
  return {
    ...(store.conversation(conversationId)?.automatico ? { agente: agenteActions(conversationId) } : {}),
    criarLembrete(input) {
      const parsed = parseReminderInput(input)
      if (mine().length >= 20) throw new Error('Esta conversa já tem 20 lembretes; cancele algum antes.')
      const r: Reminder = { id: newId(), conversationId, ...parsed, criadoEm: Date.now(), disparos: 0 }
      reminders().push(r)
      store.save()
      clock.schedule(removeReminder)
      emit({ type: 'profiles.changed' })
      return `Lembrete criado (id ${r.id}): ${describeReminder(r)}. Pedido: ${r.pedido}`
    },
    listarLembretes() {
      const list = mine()
      if (!list.length) return 'Nenhum lembrete ativo nesta conversa.'
      return list.map((r) => `- ${r.id}: ${describeReminder(r)}. Pedido: ${r.pedido}`).join('\n')
    },
    cancelarLembrete(id) {
      const r = mine().find((x) => x.id === id)
      if (!r) throw new Error(`Não achei o lembrete ${id} nesta conversa. Use listar_lembretes.`)
      removeReminder(id)
      clock.schedule(removeReminder)
      return `Lembrete ${id} cancelado.`
    },
    renomear(titulo) {
      const t = titulo.trim().slice(0, 120)
      if (!t) throw new Error('O título não pode ficar vazio.')
      const c = conv()
      c.title = t
      c.autoTitle = false
      store.save()
      emit({ type: 'profiles.changed' })
      return `Conversa renomeada para "${t}".`
    },
    listarProjetos() {
      const c = conv()
      return store.state.projects
        .filter((p) => p.profileId === c.profileId && !p.agentes)
        .map((p) => `- ${p.name}${p.fixed ? ' (conversas rápidas, sem projeto)' : ''}${p.id === c.projectId ? ' ← esta conversa está aqui' : ''}`)
        .join('\n')
    },
    mover(nome) {
      const c = conv()
      const wanted = nome.trim().toLowerCase()
      const options = store.state.projects.filter((p) => p.profileId === c.profileId)
      const target = options.find((p) => p.name.toLowerCase() === wanted) ?? options.find((p) => p.name.toLowerCase().includes(wanted))
      if (!target) throw new Error(`Não achei o projeto "${nome}". Projetos: ${options.map((p) => p.name).join(', ')}.`)
      if (target.id === c.projectId) return `A conversa já está em ${target.name}.`
      moveConversation(c, target)
      store.save()
      emit({ type: 'profiles.changed' })
      return `Conversa levada para ${target.name}.`
    },
    encerrar(escolha) {
      const r = conversations.requestClose(conversationId, escolha)
      if ('risks' in r)
        return `Não encerrei ainda. A cópia isolada tem trabalho que se perderia: ${r.risks.join(' ')} Pergunte ao Paulo: apagar mesmo assim (escolha "apagar") ou encerrar e manter a cópia (escolha "manter").`
      return 'Combinado: quando esta resposta terminar, o app escreve a memória, apaga a cópia isolada (se houver) e arquiva a conversa. Despeça-se em uma frase.'
    },
    lerMemoria() {
      const p = project()
      if (p.fixed) return 'Conversas rápidas não têm memória de projeto.'
      return readMemory(DATA_DIR, p.id).trim() || 'A memória deste projeto ainda está vazia.'
    },
    async abrirWorker({ titulo, tarefa, agente, modelo }) {
      const parent = conv()
      if (parent.parentId || parent.card) throw new Error('Um worker não abre outros workers. Peça à conversa principal.')
      const t = titulo.trim().slice(0, 80)
      if (!t || !tarefa.trim()) throw new Error('Diga o título e a tarefa do worker.')
      let agent: AgentInfo | undefined
      if (agente?.trim()) {
        agent = findAgent(agentsFor(parent), agente)
        if (!agent) throw new Error(`Não achei o agente "${agente}". Agentes: ${agentsFor(parent).map((a) => a.name).join(', ') || 'nenhum'}.`)
      }
      // Modelo: o pedido > o do agente > o da conversa principal.
      let model = parent.model
      if (modelo?.trim()) {
        const opts = await models.list(convConfigDir(parent))
        const m = matchModel(opts, modelo)
        if (!m) throw new Error(`Não achei o modelo "${modelo}". Modelos: ${opts.filter((o) => o.value && !o.outro).map((o) => `${o.value} (${o.nome})`).join(', ')}.`)
        model = m.value
      } else if (agent?.model) model = agent.model
      const w = createWorker(parent, t, agent?.name, model)
      await conversations.post(
        w.id,
        { role: 'worker', text: `Tarefa da conversa "${parent.title}"`, detail: tarefa.trim() },
        `${tarefa.trim()}\n\n(Você é um worker do Paulooza, aberto pela conversa "${parent.title}". Faça a tarefa e termine com um resumo curto (até 3 linhas): o que foi feito, onde (pasta, branch, arquivos) e o que ficou pendente. A conversa principal vê esse resumo quando o Paulo falar com ela de novo.)`
      )
      emit({ type: 'profiles.changed' })
      const where = w.copias?.length ? ` numa cópia isolada (branch ${w.copias[0].branch})` : w.cwd && !w.cwd.startsWith(tempRoot) ? ` em ${collapseHome(w.cwd)}` : ''
      const nomeModelo = modelLabel(models.cached(convConfigDir(parent)), model)
      return `Worker "${t}" aberto (id ${w.id})${agent ? ` com o agente ${agent.name}` : ''}${nomeModelo ? `, modelo ${nomeModelo}` : ''}${where}. Quando ele terminar, o Paulo vê um aviso e você recebe um resumo curto na próxima mensagem dele (não espere aqui).`
    },
    listarWorkers() {
      const list = workersOf(conversationId, false)
      if (!list.length) return 'Esta conversa não tem workers abertos.'
      const p = project()
      return list
        .map((w) => {
          const v = viewWorker(w, p)
          return `- ${w.id} "${w.title}" · ${w.agent ?? 'Claude'}${w.model ? ` (${w.model})` : ''} · ${w.status} · ${v.pasta}${v.branch ? ` (${v.branch})` : ''}${w.resultado ? `\n  último resultado: ${oneLine(w.resultado, 300)}` : ''}`
        })
        .join('\n')
    },
    async mandarParaWorker(ref, mensagem) {
      const parent = conv()
      const list = workersOf(parent.id, false)
      const r = ref.trim().toLowerCase()
      const w = list.find((x) => x.id === ref.trim()) ?? list.find((x) => x.title.toLowerCase() === r) ?? list.find((x) => x.title.toLowerCase().includes(r))
      if (!w) throw new Error(`Não achei o worker "${ref}". Workers: ${list.map((x) => `${x.id} "${x.title}"`).join(', ') || 'nenhum'}.`)
      if (!mensagem.trim()) throw new Error('Mensagem vazia.')
      await conversations.post(w.id, { role: 'worker', text: `Da conversa "${parent.title}"`, detail: mensagem.trim() }, `[Mensagem da conversa principal "${parent.title}"]\n${mensagem.trim()}`)
      return `Mandei para "${w.title}". O resumo da resposta chega na próxima mensagem do Paulo.`
    },
    listarAgentes() {
      const list = agentsFor(conv())
      if (!list.length) return 'Nenhum agente nomeado encontrado (~/.claude/agents, pasta do perfil ou .claude/agents do projeto).'
      return list.map((a) => `- ${a.name} (${a.origem}): ${oneLine(a.description, 200)}`).join('\n')
    },
    async painelTarefa({ id, titulo, coluna, resumo, etapa, arquivo }) {
      const p = project()
      if (p.fixed) throw new Error('Conversas rápidas não têm Painel.')
      const data = painelData(p.id)
      const col = parseColuna(coluna)
      const et = etapa?.trim() ? acharEtapa(etapasDo(p), etapa) : undefined
      if (etapa?.trim() && !et) throw new Error(`Etapa desconhecida "${etapa}". Etapas: ${etapasDo(p).map((e) => e.nome).join(', ')}.`)
      if (id) {
        const t = data.tarefas.find((x) => x.id === id)
        if (!t) throw new Error(`Não achei a tarefa ${id}. Use ver_painel.`)
        if (titulo?.trim()) t.titulo = limparTitulo(titulo)
        if (resumo !== undefined) t.resumo = limparResumo(resumo)
        if (et) t.etapa = et.id
        if (arquivo !== undefined) t.arquivo = arquivoDaTela(p, arquivo)
        t.atualizadoEm = Date.now()
        // Mudou de coluna: vai para o fim dela. Na mesma coluna, fica onde o Paulo deixou.
        const aviso = t.coluna !== col ? await moverCard(p, t.id, col) : undefined
        painelChanged(p.id)
        return `Tarefa ${t.id} agora em ${COLUNA_NOME[tarefaPorId(data, t.id).coluna]}.${aviso ? ` ${aviso}` : ''}`
      }
      if (!titulo?.trim()) throw new Error('Para criar a tarefa, diga o título.')
      const t: Tarefa = { id: newId(), titulo: limparTitulo(titulo), coluna: 'afazer', resumo: limparResumo(resumo), atualizadoEm: Date.now(), ...(et ? { etapa: et.id } : {}), ...(arquivo?.trim() ? { arquivo: arquivoDaTela(p, arquivo) } : {}) }
      data.tarefas.push(t)
      const aviso = col !== 'afazer' ? await moverCard(p, t.id, col) : undefined
      painelChanged(p.id)
      return `Tarefa criada (id ${t.id}) em ${COLUNA_NOME[tarefaPorId(data, t.id).coluna]}.${aviso ? ` ${aviso}` : ''}`
    },
    painelRemoverTarefa(id) {
      const p = project()
      const data = painelData(p.id)
      if (!data.tarefas.some((t) => t.id === id)) throw new Error(`Não achei a tarefa ${id}.`)
      data.tarefas = data.tarefas.filter((t) => t.id !== id)
      painelChanged(p.id)
      return 'Tarefa tirada do Painel.'
    },
    painelTestes(casos) {
      const p = project()
      if (p.fixed) throw new Error('Conversas rápidas não têm Painel.')
      painelData(p.id).testes = casos.map((c) => ({ caso: c.caso.trim(), status: c.status, obs: c.obs?.trim() ?? '' })).filter((c) => c.caso)
      painelChanged(p.id)
      return `${casos.length} testes no Painel.`
    },
    painelNotas(texto) {
      const p = project()
      if (p.fixed) throw new Error('Conversas rápidas não têm Painel.')
      painelData(p.id).notas = texto.trim()
      painelChanged(p.id)
      return 'Notas do Painel atualizadas.'
    },
    verPainel() {
      const p = project()
      if (p.fixed) return 'Conversas rápidas não têm Painel.'
      const v = viewPainel(p.id)
      const data = painelData(p.id)
      const paulo = (id: string): string => {
        const em = data.tarefas.find((t) => t.id === id)?.porPaulo
        return em ? ` [o Paulo mexeu às ${horaMin(em)}]` : ''
      }
      const cols = v.colunas
        .map(
          (c) =>
            `${c.nome}:\n${
              c.cards
                .map((k) => {
                  const extra = [
                    k.assunto ? `de "${k.assunto}"` : '',
                    k.etapa?.nome,
                    k.ligado ? `worker ${k.ligado.conversaId} ${k.ligado.status}` : '',
                    k.arquivo ? `arquivo ${k.arquivo}` : '',
                    k.conflito ? 'CONFLITO' : ''
                  ]
                    .filter(Boolean)
                    .join(', ')
                  return `  - ${k.tipo === 'worker' ? 'worker' : k.id} · ${k.titulo}${extra ? ` [${extra}]` : ''}${k.resumo ? ` (${oneLine(k.resumo, 120)})` : ''}${k.tipo === 'tarefa' ? paulo(k.id) : ''}`
                })
                .join('\n') || '  (vazio)'
            }`
        )
        .join('\n')
      const tests = v.testes.map((t) => `  - ${t.caso}: ${t.status}${t.obs ? ` (${t.obs})` : ''}`).join('\n')
      const excluidas = (data.excluidasPeloPaulo ?? []).map((e) => `  - ${e.titulo} (às ${horaMin(e.em)})`).join('\n')
      const etapas = etapasDo(p).map((e) => `${e.nome}${e.agente ? ` (${e.agente})` : ''}`).join(' → ')
      return `${cols}\nEtapas do projeto: ${etapas}. Branch base: ${p.baseBranch || 'main'}.\nTestes:\n${tests || '  (nenhum)'}\nNotas: ${v.notas || '(vazio)'}${excluidas ? `\nExcluídas pelo Paulo:\n${excluidas}` : ''}\n(Na tela o Paulo também cria, edita, arrasta e exclui tarefas; a ordem dentro da coluna é a dele. Card com etapa que vai para Fazendo abre o worker da etapa; Validação → Pronto aprova.)`
    },
    ...(store.conversation(conversationId)?.card ? { meuCard: (input: { coluna?: string; resumo?: string; arquivo?: string }) => meuCard(conversationId, input) } : {}),
    gravarMemoria(texto) {
      const p = project()
      if (conv().card) throw new Error('Worker de card não grava memória do projeto: o resumo do card (meu_card) é a memória.')
      if (p.fixed) throw new Error('Conversas rápidas não têm memória de projeto. Leve a conversa para um projeto antes.')
      if (!texto.trim()) throw new Error('Nada para anotar.')
      appendMemory(DATA_DIR, p.id, p.name, `${conv().title} (anotado durante a conversa)`, texto)
      return 'Anotado na memória do projeto.'
    }
  }
}

// ---------- workers (SPEC seção 14) ----------

/** Agentes que esta conversa enxerga: do projeto, do perfil e do Mac. */
function agentsFor(conv: StoredConversation): AgentInfo[] {
  const pastas = [conv.cwd, ...(conv.extraDirs ?? []), ...(store.project(conv.projectId)?.pastas.map(expandHome) ?? [])].filter(
    (p): p is string => !!p && !p.startsWith(tempRoot)
  )
  const perfil = conv.configDir ? expandHome(conv.configDir) : undefined
  return listAgents({
    projeto: [...new Set(pastas)],
    perfil,
    plugins: claudeCfg.enabledPluginDirsNow(perfil ?? ''),
    // Com conta própria, o perfil só vê os agentes dele (importados ou criados na tela Claude).
    mac: perfil ? null : undefined
  })
}

/** Worker novo: nas pastas originais da conversa principal (que é dona delas, então ganha uma cópia). */
function createWorker(parent: StoredConversation, title: string, agent?: string, model?: string): StoredConversation {
  const w: StoredConversation = {
    id: newId(),
    profileId: parent.profileId,
    projectId: parent.projectId,
    title,
    autoTitle: false,
    status: 'parado',
    configDir: parent.configDir,
    parentId: parent.id,
    agent,
    model,
    createdAt: Date.now()
  }
  store.state.conversations.push(w)
  const originals = [parent.cwd, ...(parent.extraDirs ?? [])]
    .map((p) => parent.copias?.find((c) => c.path === p)?.original ?? p)
    .filter((p): p is string => !!p && !p.startsWith(tempRoot))
  conversations.assignFolders(w, originals)
  store.save()
  return w
}

/**
 * O worker terminou uma resposta (SPEC 17b, 2a): o chat principal NÃO é acordado. O card (ou a
 * lista de novidades do Painel) recebe um resumo curto; a conversa principal só mostra um aviso
 * e recebe as novidades junto com a próxima mensagem do Paulo.
 */
function workerDone(w: StoredConversation, text: string): void {
  if (w.card) return cardWorkerDone(w, text)
  const parent = w.parentId ? store.conversation(w.parentId) : undefined
  if (!parent || parent.archived) return
  const project = store.project(w.projectId)
  if (project && !project.fixed) {
    anotarNovidade(painelData(project.id), `Worker "${w.title}"${w.agent ? ` (${w.agent})` : ''} terminou: ${oneLine(text, 220)}`)
    painelChanged(project.id)
  } else {
    parent.contextoPendente = [...(parent.contextoPendente ?? []), `o worker "${w.title}" terminou: ${oneLine(text, 220)}`]
    emit({ type: 'painel.updated', projectId: w.projectId })
  }
  const list = store.getMessages(parent.id)
  const m = { id: newId(), at: Date.now(), role: 'worker' as const, text: `Worker "${w.title}"${w.agent ? ` (${w.agent})` : ''} terminou`, detail: oneLine(text, 400) }
  list.push(m)
  store.saveMessages(parent.id)
  store.save()
  emit({ type: 'message.added', conversationId: parent.id, message: m })
}

function workerHeard(w: StoredConversation, text: string): void {
  const parent = w.parentId ? store.conversation(w.parentId) : undefined
  if (!parent || parent.archived) return
  parent.contextoPendente = [...(parent.contextoPendente ?? []), `para "${w.title}": ${text.trim().slice(0, 1500)}`]
  const list = store.getMessages(parent.id)
  const m = { id: newId(), at: Date.now(), role: 'worker' as const, text: `Você falou com o worker "${w.title}"`, detail: oneLine(text, 300) }
  list.push(m)
  store.saveMessages(parent.id)
  store.save()
  emit({ type: 'message.added', conversationId: parent.id, message: m })
}

function systemAppend(conv: StoredConversation, project: StoredProject): string {
  const profile = store.profile(conv.profileId)
  if (!profile) return ''
  const parts: string[] = []
  const agora = new Date()
  parts.push(
    `Agora (início desta resposta): ${agora.toLocaleString('pt-BR', { dateStyle: 'full', timeStyle: 'short' })}, fuso ${Intl.DateTimeFormat().resolvedOptions().timeZone} (UTC${-agora.getTimezoneOffset() / 60 >= 0 ? '+' : ''}${-agora.getTimezoneOffset() / 60}). Use isso para lembretes.`
  )
  const ativos = reminders().filter((r) => r.conversationId === conv.id)
  parts.push(
    ativos.length
      ? `Lembretes ativos desta conversa agora (o Paulo pode cancelar pela tela; esta lista vale mais que o histórico):\n${ativos.map((r) => `- ${r.id}: ${describeReminder(r)}. Pedido: ${r.pedido}`).join('\n')}`
      : 'Esta conversa não tem lembretes ativos agora (se algum foi criado antes, já tocou ou foi cancelado).'
  )
  parts.push(
    `Você está no Paulooza, o app do Paulo. Perfil: ${profile.name}. ` +
      (project.agentes
        ? `Você é o agente automático "${conv.title}": roda sozinho no horário (${describeAgenda(conv.automatico?.agenda ?? {})}). Entre execuções, o Paulo pode conversar com você aqui.`
        : project.fixed
          ? 'Esta é uma conversa rápida, sem projeto.'
          : `Projeto (frente de trabalho): ${project.name}.`)
  )
  const pastas = [conv.cwd, ...(conv.extraDirs ?? [])].filter((p): p is string => !!p && !p.startsWith(tempRoot))
  if (pastas.length > 1) parts.push(`Pastas desta frente: ${pastas.map(collapseHome).join(', ')}.`)
  if (profile.roots.length)
    parts.push(`Pastas-raiz do perfil (os projetos do Paulo ficam aqui): ${profile.roots.join(', ')}.`)
  for (const c of conv.copias ?? [])
    parts.push(
      `A pasta ${collapseHome(c.original)} estava ocupada por outra conversa, então esta roda numa cópia isolada (git worktree) em ${c.path}, na branch ${c.branch}. ` +
        'Trabalhe só na cópia; não mexa na pasta original.'
    )
  const jira = jiraMcpFor(conv) ? store.state.jira : undefined
  if (jira)
    parts.push(
      `O Jira do Paulo (${jira.site}, cloudId ${jira.cloudId}) está conectado pelas ferramentas mcp__${JIRA_SERVER}__* (MCP oficial da Atlassian). ` +
        'Ler cards roda direto; criar, editar, comentar ou mover cards pede permissão. Não mexa em card sem o Paulo pedir.'
    )
  if (profile.instructions.trim()) parts.push(`Instruções gerais do perfil ${profile.name}:\n${profile.instructions.trim()}`)
  if (!project.fixed) {
    const memoria = memoryForPrompt(DATA_DIR, project.id)
    if (memoria)
      parts.push(
        `Memória do projeto (o que as conversas anteriores fizeram, decidiram e deixaram pendente; arquivo ${memoryPath(DATA_DIR, project.id)}):\n${memoria}`
      )
  }
  return parts.join('\n')
}

// ---------- visões para a tela ----------

const tempRoot = store.tempDir('_').replace(/_$/, '')

/** Resumo curto (uma linha) de um texto em markdown. */
function oneLine(md: string | undefined, max = 160): string | undefined {
  if (!md) return undefined
  const t = md.replace(/```[\s\S]*?```/g, ' ').replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t
}

const workersOf = (parentId: string, archived = false): StoredConversation[] =>
  store.state.conversations.filter((w) => w.parentId === parentId && !!w.archived === archived)

function viewWorker(w: StoredConversation, project: StoredProject): Worker {
  return {
    id: w.id,
    title: w.title,
    agent: w.agent ?? 'Claude',
    modelo: w.model,
    status: w.status,
    resumo: oneLine(w.resultado) ?? (w.status === 'trabalhando' ? 'Trabalhando…' : ''),
    pasta: folderLabel(w.cwd, tempRoot) ?? (project.pastas[0] ? basename(project.pastas[0]) : 'pasta temporária'),
    branch: w.copias?.[0]?.branch ?? ''
  }
}

function viewConversation(c: StoredConversation, project: StoredProject): Conversation {
  const cwd = c.cwd
  return {
    workers: workersOf(c.id, false).map((w) => viewWorker(w, project)),
    id: c.id,
    title: c.title,
    status: c.status,
    pendentes: c.pendentes,
    pasta: folderLabel(cwd, tempRoot) ?? (project.pastas[0] && !cwd ? basename(project.pastas[0]) : undefined),
    cwd,
    sessionId: c.sessionId,
    modelo: c.model,
    agente: c.agent,
    automatico: c.automatico ? viewAutomatico(c) : undefined,
    silenciada: c.silenciada || undefined,
    placement: c.placement,
    copias: c.copias?.map((x) => ({ pasta: basename(x.original), branch: x.branch, caminho: x.path })),
    closedAt: c.closedAt,
    voltaAs: c.pausa ? voltaAsLabel(c.pausa.ate) : undefined,
    lembretes: reminders()
      .filter((r) => r.conversationId === c.id)
      .sort((a, b) => a.quando - b.quando)
      .map((r) => ({ id: r.id, pedido: r.pedido, quando: describeReminder(r) })),
    pausa: c.pausa,
    guardadas: c.filaPausa?.length || undefined,
    cardId: c.card?.tarefaId,
    etapaNome: c.card ? nomeEtapa(project, c.card.etapa) : undefined
  }
}

function viewProject(p: StoredProject): Project {
  const convs = store.state.conversations.filter((c) => c.projectId === p.id)
  return {
    id: p.id,
    name: p.name,
    fixed: p.fixed,
    agentes: p.agentes,
    pastas: p.pastas,
    alwaysAllow: p.alwaysAllow,
    permissionMode: p.permissionMode,
    limite: p.limite,
    etapas: p.fixed ? undefined : etapasDo(p),
    baseBranch: p.baseBranch,
    conversations: convs.filter((c) => !c.archived && !c.parentId && !c.card).map((c) => viewConversation(c, p)),
    archived: convs.filter((c) => c.archived && !c.parentId).map((c) => viewConversation(c, p)),
    // Workers dos cards: são do Painel, não de uma conversa (ficam embaixo do item Painel).
    painelWorkers: convs.filter((c) => !c.archived && c.card).map((c) => viewConversation(c, p))
  }
}

// ---------- agentes automáticos (SPEC seção 16) ----------

function viewAutomatico(c: StoredConversation): NonNullable<Conversation['automatico']> {
  const a = c.automatico!
  return {
    instrucoes: a.instrucoes,
    agenda: a.agenda,
    agendaTexto: describeAgenda(a.agenda),
    ativo: a.ativo,
    proximo: a.ativo ? whenShort(a.proximo, Date.now()) : undefined,
    execucoes: a.execucoes,
    memoria: a.memoria,
    checagem: a.checagem,
    pasta: c.cwd && !c.cwd.startsWith(tempRoot) ? collapseHome(c.cwd) : undefined
  }
}

function requireAgente(id: string): StoredConversation {
  const c = requireConversation(id)
  if (!c.automatico || c.archived) throw new HttpError(404, 'Agente não encontrado.')
  return c
}

function cleanSilencio(raw: Silencio | null): Silencio | undefined {
  if (!raw) return undefined
  const ok = (v: string): boolean => /^([01]?\d|2[0-3]):[0-5]\d$/.test(v?.trim() ?? '')
  if (!ok(raw.inicio) || !ok(raw.fim)) throw new HttpError(400, 'Horário de silêncio inválido (use HH:MM).')
  return { inicio: raw.inicio.trim(), fim: raw.fim.trim(), fimDeSemana: !!raw.fimDeSemana }
}

function cleanChecagem(c: Checagem | null | undefined): Checagem | undefined {
  if (!c) return undefined
  const problem = checagemProblem(c)
  if (problem) throw new HttpError(400, problem)
  return limparChecagem(c)
}

function cleanAgenda(a: Agenda | undefined): Agenda {
  const agenda: Agenda = {
    ...(a?.aCadaMin !== undefined && a.aCadaMin !== null ? { aCadaMin: Math.round(Number(a.aCadaMin)) } : {}),
    ...(a?.horario ? { horario: String(a.horario).trim() } : {}),
    ...(a?.diasUteis ? { diasUteis: true } : {})
  }
  const problem = agendaProblem(agenda)
  if (problem) throw new HttpError(400, problem)
  return agenda
}

/** Pasta do agente: dentro das raízes do perfil; vazia = pasta temporária. */
function agentePasta(profile: StoredProfile, conv: StoredConversation, pasta: string | undefined): void {
  if (!pasta?.trim()) {
    conv.cwd = store.tempDir(conv.id)
    return
  }
  const full = expandHome(cleanFolder(pasta))
  if (!insideRoots(full, profile.roots)) throw new HttpError(400, `A pasta precisa estar dentro das raízes do perfil (${profile.roots.join(', ')}).`)
  // O agente roda direto na pasta (sem ser dono dela nem pedir cópia): ele mais lê do que escreve.
  conv.cwd = full
}

function agenteNomeado(conv: StoredConversation, nome: string | undefined): string | undefined {
  if (!nome?.trim()) return undefined
  const a = findAgent(agentsFor(conv), nome)
  if (!a) throw new HttpError(400, `Não achei o agente "${nome}". Agentes: ${agentsFor(conv).map((x) => x.name).join(', ') || 'nenhum'}.`)
  return a.name
}

async function agenteModelo(conv: StoredConversation, modelo: string | undefined): Promise<string | undefined> {
  if (!modelo?.trim()) return undefined
  const m = matchModel(await models.list(convConfigDir(conv)), modelo)
  if (!m) throw new HttpError(400, `Modelo desconhecido: ${modelo}`)
  return m.value
}

async function criarAgente(profile: StoredProfile, input: AgenteInput): Promise<StoredConversation> {
  const nome = input.nome?.trim().slice(0, 60)
  if (!nome) throw new HttpError(400, 'Dê um nome ao agente.')
  if (!input.instrucoes?.trim()) throw new HttpError(400, 'Escreva o que o agente faz em cada execução.')
  const agenda = cleanAgenda(input.agenda)
  const conv = newConversation(store.agentesProject(profile.id), profile)
  try {
    conv.title = nome
    conv.autoTitle = false
    agentePasta(profile, conv, input.pasta)
    conv.agent = agenteNomeado(conv, input.agente)
    conv.model = await agenteModelo(conv, input.modelo)
    const a = conv.agent ? findAgent(agentsFor(conv), conv.agent) : undefined
    if (!conv.model && a?.model) conv.model = a.model
    conv.automatico = {
      instrucoes: input.instrucoes.trim(),
      agenda,
      ativo: true,
      proximo: nextRun(agenda, Date.now()),
      execucoes: 0,
      checagem: cleanChecagem(input.checagem)
    }
  } catch (e) {
    store.state.conversations = store.state.conversations.filter((c) => c.id !== conv.id)
    throw e
  }
  store.save()
  emit({ type: 'profiles.changed' })
  return conv
}

async function editarAgente(conv: StoredConversation, input: Partial<AgenteInput> & { ativo?: boolean }): Promise<void> {
  const a = conv.automatico!
  const profile = requireProfile(conv.profileId)
  if (input.nome !== undefined) {
    if (!input.nome.trim()) throw new HttpError(400, 'Dê um nome ao agente.')
    conv.title = input.nome.trim().slice(0, 60)
  }
  if (input.instrucoes !== undefined) {
    if (!input.instrucoes.trim()) throw new HttpError(400, 'Escreva o que o agente faz em cada execução.')
    a.instrucoes = input.instrucoes.trim()
  }
  if (input.agenda !== undefined) {
    a.agenda = cleanAgenda(input.agenda)
    a.proximo = nextRun(a.agenda, Date.now())
  }
  if (input.checagem !== undefined) {
    a.checagem = cleanChecagem(input.checagem)
    a.foto = undefined // a primeira checagem com a regra nova conta tudo como novidade
  }
  if (input.pasta !== undefined) agentePasta(profile, conv, input.pasta)
  if (input.agente !== undefined) conv.agent = agenteNomeado(conv, input.agente)
  if (input.modelo !== undefined) await conversations.setModel(conv.id, await agenteModelo(conv, input.modelo))
  if (input.ativo !== undefined && input.ativo !== a.ativo) {
    a.ativo = !!input.ativo
    if (a.ativo) a.proximo = nextRun(a.agenda, Date.now())
  }
  store.save()
  emit({ type: 'profiles.changed' })
}

function horaMin(t: number): string {
  const d = new Date(t)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Uma execução: sessão nova, aviso "Execução das HH:MM" e o pedido com a memória. */
async function rodarAgente(conv: StoredConversation, manual: boolean): Promise<void> {
  const a = conv.automatico!
  const now = Date.now()
  if (!manual) a.proximo = nextRun(a.agenda, now)
  if (conversations.isRunning(conv.id)) {
    store.save()
    return // a anterior (ou uma conversa do Paulo com o agente) ainda roda: pula esta vez
  }
  // Checar (sem modelo): olha o Jira em código; sem novidade, não abre sessão do Claude.
  let extra: string | undefined
  if (a.checagem) {
    const r = await checarJira(conv, a.checagem, manual)
    if (r.pular) return
    extra = r.extra
  }
  a.ultimo = now
  a.execucoes++
  conv.sessionId = undefined // sessão nova: o que precisa lembrar está na memória do agente
  conv.silenciada = undefined
  const avisoId = newId()
  a.atual = { avisoId }
  store.save()
  const data = new Date(now).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
  try {
    await conversations.post(
      conv.id,
      { id: avisoId, role: 'aviso', text: `${manual ? 'Execução pedida' : 'Execução'} das ${horaMin(now)}`, execucao: { estado: 'rodando' } },
      runPrompt(conv.title, a.instrucoes, a.memoria, data, extra)
    )
  } catch (e) {
    a.atual = undefined
    store.save()
    log('agente não rodou', conv.id, e)
  }
  emit({ type: 'profiles.changed' })
}

/**
 * Passo "checar" de um agente com checagem: busca o quadro do Jira (sem modelo) e compara com a última
 * fotografia. `pular` = não chamar o Claude (a execução já foi registrada na conversa).
 */
async function checarJira(conv: StoredConversation, checagem: Checagem, manual: boolean): Promise<{ pular: boolean; extra?: string }> {
  const a = conv.automatico!
  const now = Date.now()
  const registrar = (estado: 'sem-novidade' | 'erro', resumo: string): void => {
    a.ultimo = now
    a.checagens = (a.checagens ?? 0) + 1
    conversations.addNotice(conv.id, { role: 'aviso', text: `Checagem das ${horaMin(now)}`, execucao: { estado, resumo } })
    conv.silenciada = undefined
    store.save()
    emit({ type: 'profiles.changed' })
  }
  let foto: Foto
  try {
    foto = fotografar(await jiraBoard(true), checagem)
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    if (manual) return { pular: false } // o Paulo pediu: deixa o Claude tentar
    registrar('erro', `Não consegui olhar o Jira: ${msg}`.slice(0, 200))
    return { pular: true }
  }
  const dif = comparar(a.foto, foto)
  if (!dif.novidade && !manual) {
    a.foto = foto
    registrar('sem-novidade', `Sem mudança nos ${Object.keys(foto).length} cards vigiados (sem gastar tokens).`)
    return { pular: true }
  }
  a.foto = foto
  return { pular: false, extra: promptChecagem(checagem, foto, dif) }
}

async function tickAgentes(): Promise<void> {
  const now = Date.now()
  for (const c of store.state.conversations) {
    const a = c.automatico
    if (!a || !a.ativo || c.archived || a.proximo > now) continue
    await rodarAgente(c, false)
  }
}

function agenteActions(conversationId: string): NonNullable<AppActions['agente']> {
  return {
    avisarPaulo(resumo) {
      const c = requireConversation(conversationId)
      const a = c.automatico
      if (!a) throw new Error('Só agentes automáticos avisam o Paulo assim.')
      const texto = resumo.trim().slice(0, 500)
      if (!texto) throw new Error('Diga a novidade.')
      if (a.atual) a.atual.novidade = texto
      store.save()
      return a.atual
        ? 'Combinado: quando esta execução terminar, o Paulo vê a conversa e recebe a notificação.'
        : 'Anotado (fora de uma execução automática, ele já está vendo esta conversa).'
    },
    guardarMemoria(texto) {
      const c = requireConversation(conversationId)
      if (!c.automatico) throw new Error('Só agentes automáticos têm esta memória.')
      const t = texto.trim()
      if (t.length > MAX_MEMORIA) throw new Error(`Memória grande demais (${t.length} caracteres; o máximo é ${MAX_MEMORIA}). Resuma.`)
      c.automatico.memoria = t || undefined
      store.save()
      emit({ type: 'profiles.changed' })
      return 'Memória do agente atualizada.'
    }
  }
}

/** Fim de uma execução: sem novidade, fica parado e quieto; com novidade ou erro, espera o Paulo. */
function agenteTerminou(conv: StoredConversation, failure?: string): Status {
  const a = conv.automatico!
  const atual = a.atual!
  a.atual = undefined
  const estado = failure ? 'erro' : atual.novidade ? 'novidade' : 'sem-novidade'
  const ultima = [...store.getMessages(conv.id)].reverse().find((m) => m.role === 'claude' && m.text.trim())
  const resumo = atual.novidade ?? (ultima ? oneLine(ultima.text, 160) : undefined)
  conversations.patchMessage(conv.id, atual.avisoId, { execucao: { estado, resumo } })
  const profile = store.profile(conv.profileId)
  conv.silenciada = estado === 'novidade' && emSilencio(profile?.silencio, Date.now()) ? true : undefined
  store.save()
  return estado === 'sem-novidade' ? 'parado' : 'esperando'
}

function viewProfiles(): Profile[] {
  return store.state.profiles.map((p) => ({
    id: p.id,
    name: p.name,
    initial: p.initial,
    roots: p.roots,
    instructions: p.instructions,
    account: accounts.view(p),
    projects: store.state.projects.filter((pr) => pr.profileId === p.id).map(viewProject),
    silencio: p.silencio,
    repoTime: p.repoTime
  }))
}

function newConversation(project: StoredProject, profile: StoredProfile): StoredConversation {
  const conv: StoredConversation = {
    id: newId(),
    profileId: project.profileId,
    projectId: project.id,
    title: 'Nova conversa',
    autoTitle: true,
    status: 'parado',
    configDir: accounts.configDirFor(profile), // a conta fica presa à conversa
    createdAt: Date.now()
  }
  store.state.conversations.push(conv)
  const order = store.state.order.conversations[project.id]
  if (order) order.push(conv.id) // conversa nova entra no fim
  return conv
}

function newProject(profile: StoredProfile, name: string): StoredProject {
  const project: StoredProject = {
    id: newId(),
    profileId: profile.id,
    name,
    pastas: [],
    permissionMode: 'so-arriscado',
    alwaysAllow: [],
    createdAt: Date.now()
  }
  store.state.projects.push(project)
  const order = store.state.order.projects[profile.id]
  if (order) order.push(project.id)
  return project
}

/** Ordem atual das conversas de um projeto (a salva, com as que faltam no fim). */
function conversationOrder(projectId: string): string[] {
  const ids = store.state.conversations.filter((c) => c.projectId === projectId && !c.archived && !c.parentId && !c.card).map((c) => c.id)
  const saved = (store.state.order.conversations[projectId] ?? []).filter((id) => ids.includes(id))
  return [...saved, ...ids.filter((id) => !saved.includes(id))]
}

function moveConversation(conv: StoredConversation, target: StoredProject, index?: number): void {
  const from = requireProject(conv.projectId)
  if (conv.card && from.id !== target.id) throw new HttpError(400, 'O worker de um card fica no Painel do projeto dele.')
  if (target.profileId !== conv.profileId)
    throw new HttpError(400, 'A conversa não muda de perfil: ela fica na conta em que nasceu.')
  if (from.id !== target.id && (from.agentes || target.agentes))
    throw new HttpError(400, 'Agentes automáticos ficam em "Agentes", e conversas não entram lá.')
  if (from.id === target.id) {
    const ids = conversationOrder(target.id).filter((id) => id !== conv.id)
    ids.splice(Math.max(0, Math.min(index ?? ids.length, ids.length)), 0, conv.id)
    store.state.order.conversations[target.id] = ids
    return
  }
  store.state.order.conversations[from.id] = conversationOrder(from.id).filter((id) => id !== conv.id)
  const ids = conversationOrder(target.id)
  conv.projectId = target.id
  for (const w of store.state.conversations) if (w.parentId === conv.id) w.projectId = target.id // os workers vão junto
  ids.splice(Math.max(0, Math.min(index ?? ids.length, ids.length)), 0, conv.id)
  store.state.order.conversations[target.id] = ids
  if (conv.placement) conv.placement = { kind: 'movida' }
  if (conv.cwd) addFolders(target, [conv.cwd, ...(conv.extraDirs ?? [])])
  // Projeto que o "+" criou só para esta conversa e ficou vazio: some.
  if (from.createdFor === conv.id && !store.state.conversations.some((c) => c.projectId === from.id)) {
    store.state.projects = store.state.projects.filter((p) => p.id !== from.id)
    delete store.state.order.conversations[from.id]
    const po = store.state.order.projects[from.profileId]
    if (po) store.state.order.projects[from.profileId] = po.filter((id) => id !== from.id)
  }
}

// ---------- Painel do projeto (SPEC seção 14) ----------

function painelData(projectId: string): PainelData {
  const data = ((store.state.paineis ??= {})[projectId] ??= { ...emptyPainelData(), colunasV2: true })
  normalizarOrdem(data)
  // Em andamento → Fazendo, Esperando você → Validação (uma vez); cards de task antigos ganham o assunto da spec.
  if (converterColunas(data) || preencherAssuntos(data)) store.save()
  return data
}

/** Projeto com Painel (as conversas rápidas não têm). */
function painelProject(projectId: string): StoredProject {
  const p = requireProject(projectId)
  if (p.fixed) throw new HttpError(400, 'Conversas rápidas não têm Painel.')
  return p
}

function colunaDaTela(raw: unknown): Coluna {
  if (typeof raw === 'string' && (COLUNAS as string[]).includes(raw)) return raw as Coluna
  throw new HttpError(400, 'Coluna inválida.')
}

function textoDaTela<T>(fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e))
  }
}

type PainelTelaBody = { titulo?: unknown; resumo?: unknown; coluna?: unknown; posicao?: unknown; etapa?: unknown; base?: unknown; arquivo?: unknown }

/** Etapa vinda da tela: id de uma etapa do projeto; "" tira a etapa (tarefa simples). */
function etapaDaTela(p: StoredProject, raw: unknown): string | undefined {
  if (raw === '' || raw === null) return undefined
  const e = typeof raw === 'string' ? etapasDo(p).find((x) => x.id === raw) : undefined
  if (!e) throw new HttpError(400, 'Etapa inválida.')
  return e.id
}

/** O Paulo cria uma tarefa pela tela (no fim da coluna, ou na posição pedida). Nasce na primeira etapa. */
async function painelCriarDaTela(projectId: string, body: PainelTelaBody): Promise<void> {
  const p = painelProject(projectId)
  const data = painelData(projectId)
  const coluna = body.coluna === undefined ? 'afazer' : colunaDaTela(body.coluna)
  const now = Date.now()
  const etapa = body.etapa !== undefined ? etapaDaTela(p, body.etapa) : etapasDo(p)[0]?.id
  const t: Tarefa = { id: newId(), titulo: textoDaTela(() => limparTitulo(body.titulo)), resumo: limparResumo(body.resumo), coluna: 'afazer', atualizadoEm: now, porPaulo: now, ...(etapa ? { etapa } : {}) }
  data.tarefas.push(t)
  try {
    if (coluna !== 'afazer') await moverCard(p, t.id, coluna, typeof body.posicao === 'number' ? body.posicao : undefined)
    else if (typeof body.posicao === 'number') data.tarefas = moverTarefa(data.tarefas, t.id, coluna, body.posicao)
  } catch (e) {
    painelChanged(projectId)
    throw new HttpError(409, e instanceof Error ? e.message : String(e))
  }
  painelChanged(projectId)
}

/** O Paulo edita, muda de coluna, troca a etapa ou reordena uma tarefa pela tela. */
async function painelEditarDaTela(projectId: string, id: string, body: PainelTelaBody): Promise<void> {
  const p = painelProject(projectId)
  const data = painelData(projectId)
  const t = data.tarefas.find((x) => x.id === id)
  if (!t) throw new HttpError(404, 'Tarefa não encontrada.')
  if (body.titulo !== undefined) t.titulo = textoDaTela(() => limparTitulo(body.titulo))
  if (body.resumo !== undefined) t.resumo = limparResumo(body.resumo)
  if (body.etapa !== undefined) t.etapa = etapaDaTela(p, body.etapa)
  if (body.base !== undefined) t.base = cleanBranch(body.base)
  if (body.arquivo !== undefined) t.arquivo = arquivoDaTela(p, body.arquivo)
  t.atualizadoEm = t.porPaulo = Date.now()
  if (body.coluna !== undefined || body.posicao !== undefined) {
    const coluna = body.coluna === undefined ? t.coluna : colunaDaTela(body.coluna)
    const posicao = typeof body.posicao === 'number' ? body.posicao : undefined
    try {
      if (coluna !== t.coluna) await moverCard(p, id, coluna, posicao)
      else data.tarefas = moverTarefa(data.tarefas, id, coluna, posicao)
    } catch (e) {
      painelChanged(projectId)
      throw new HttpError(409, e instanceof Error ? e.message : String(e))
    }
  }
  painelChanged(projectId)
}

/** Arquivo .md ligado pela tela (ou pelo editor): caminho completo, dentro das raízes do perfil. "" desliga. */
function arquivoDaTela(p: StoredProject, raw: unknown): string | undefined {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return undefined
  const full = expandHome(s)
  if (!isAbsolute(full) || !/\.(md|markdown)$/i.test(full)) throw new HttpError(400, 'Ligue um arquivo .md (caminho completo).')
  if (!existsSync(full)) throw new HttpError(400, `O arquivo ${full} não existe.`)
  if (!insideRoots(full, store.profile(p.profileId)?.roots ?? []) && !full.startsWith(store.copiesDir()))
    throw new HttpError(400, 'O arquivo precisa estar dentro das pastas-raiz do perfil.')
  return full
}

/** Nome de branch vindo da tela ("" = sem, usa o padrão). */
function cleanBranch(raw: unknown): string | undefined {
  const s = typeof raw === 'string' ? raw.trim() : ''
  if (!s) return undefined
  if (!/^[\w][\w./-]{0,100}$/.test(s) || s.includes('..')) throw new HttpError(400, `Nome de branch inválido: ${s}`)
  return s
}

function painelExcluirDaTela(projectId: string, id: string): void {
  painelProject(projectId)
  const data = painelData(projectId)
  const t = data.tarefas.find((x) => x.id === id)
  if (!t) throw new HttpError(404, 'Tarefa não encontrada.')
  data.tarefas = data.tarefas.filter((x) => x !== t)
  data.excluidasPeloPaulo = [...(data.excluidasPeloPaulo ?? []), { titulo: t.titulo, em: Date.now() }].slice(-10)
  painelChanged(projectId)
}

function workerInfos(projectId: string): WorkerInfo[] {
  const project = requireProject(projectId)
  return store.state.conversations
    .filter((w) => w.projectId === projectId && w.parentId && !w.archived)
    .map((w) => {
      const v = viewWorker(w, project)
      return { id: w.id, parentId: w.parentId!, titulo: w.title, status: w.status, agente: w.agent, resumo: v.resumo || undefined, pasta: v.pasta, branch: v.branch || undefined }
    })
}

/** Workers ligados aos cards: status e agente (para o card mostrar e abrir). */
function ligadosDo(data: PainelData): Record<string, { status: string; agente?: string }> {
  const out: Record<string, { status: string; agente?: string }> = {}
  for (const t of data.tarefas) {
    const w = t.workerId ? store.conversation(t.workerId) : undefined
    if (w) out[w.id] = { status: w.archived ? 'concluido' : w.status, agente: w.agent }
  }
  return out
}

function viewPainel(projectId: string): Painel {
  const p = requireProject(projectId)
  const data = painelData(projectId)
  const etapas = etapasDo(p)
  const v = buildPainel(data, workerInfos(projectId), etapas, ligadosDo(data))
  const d = new Date(v.atualizadoEm || Date.now())
  return {
    projectId,
    atualizadoAs: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    resumo: v.resumo,
    colunas: v.colunas.map((c) => ({
      ...c,
      cards: c.cards.map((card) => ({
        ...card,
        worker: card.worker ? { ...card.worker, status: card.worker.status as Status } : undefined,
        ligado: card.ligado ? { ...card.ligado, status: card.ligado.status as Status } : undefined
      }))
    })),
    testes: v.testes,
    notas: v.notas,
    etapas: etapas.map((e) => ({ id: e.id, nome: e.nome }))
  }
}

function painelChanged(projectId: string): void {
  painelData(projectId).atualizadoEm = Date.now()
  store.save()
  emit({ type: 'painel.updated', projectId })
}

// ---------- fluxo pelo Painel: o card é quem orquestra (SPEC 17b, item 2a) ----------

/** Etapas do projeto; sem configuração, o padrão (Spec, Tasks, Execução, QA, no Sonnet). */
function etapasDo(p: StoredProject): Etapa[] {
  return p.etapas?.length ? p.etapas : etapasPadrao()
}

/** Branch onde o trabalho do card é juntado: a do card, a do projeto ou main. */
const baseDo = (p: StoredProject, t?: Tarefa): string => t?.base || p.baseBranch || 'main'

const tarefaPorId = (data: PainelData, id: string): Tarefa => {
  const t = data.tarefas.find((x) => x.id === id)
  if (!t) throw new Error(`Não achei a tarefa ${id}.`)
  return t
}

/** O card de um worker do Painel (se ainda existir). */
function cardDoWorker(w: StoredConversation): { p: StoredProject; data: PainelData; t: Tarefa } | undefined {
  const p = w.card ? store.project(w.projectId) : undefined
  if (!p || p.fixed) return undefined
  const data = painelData(p.id)
  const t = data.tarefas.find((x) => x.id === w.card!.tarefaId)
  return t ? { p, data, t } : undefined
}

/** Etapa de um card sem etapa que vai para Fazendo: a de Execução, senão a primeira. */
function etapaParaTarefaSolta<T extends { nome: string }>(etapas: T[]): T | undefined {
  const norm = (x: string): string => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  return etapas.find((e) => /execu|implement|desenvolv/.test(norm(e.nome))) ?? etapas[0]
}

const nomeEtapa = (p: StoredProject, id?: string): string => etapasDo(p).find((e) => e.id === id)?.nome ?? 'sem etapa'

/**
 * Move um card de coluna com as consequências do fluxo:
 *   para Fazendo (card com etapa): abre o worker da etapa, ligado ao card (ou acorda o que já existe);
 *   para Pronto (card com etapa): aprovar (junta o trabalho e passa para a próxima etapa).
 * Devolve um aviso curto do que aconteceu.
 */
async function moverCard(p: StoredProject, id: string, col: Coluna, posicao?: number): Promise<string | undefined> {
  const data = painelData(p.id)
  const de = tarefaPorId(data, id).coluna
  if (col === 'pronto' && de !== 'pronto' && tarefaPorId(data, id).etapa) return aprovarCard(p, id, posicao)
  data.tarefas = moverTarefa(data.tarefas, id, col, posicao)
  const t = tarefaPorId(data, id)
  if (col !== 'fazendo' || de === 'fazendo') return undefined
  // Card sem etapa (ex.: criado pelo Claude) arrastado para Fazendo: o Paulo quer que comece.
  // Entra na etapa de Execução (ou na primeira, se o projeto não tiver uma com esse nome).
  if (!t.etapa) {
    const etapas = etapasDo(p)
    const e = etapaParaTarefaSolta(etapas)
    if (!e) return undefined
    t.etapa = e.id
  }
  try {
    return await abrirWorkerDoCard(p, t)
  } catch (e) {
    data.tarefas = moverTarefa(data.tarefas, id, de) // não abriu: o card volta
    throw e
  }
}

/** Arrastar para Fazendo: o worker da etapa (agente, modelo, instrução) com o card no pedido. */
async function abrirWorkerDoCard(p: StoredProject, t: Tarefa): Promise<string> {
  const etapa = etapasDo(p).find((e) => e.id === t.etapa)
  if (!etapa) throw new Error('A etapa deste card não existe mais. Escolha outra no menu do card.')
  const atual = t.workerId ? store.conversation(t.workerId) : undefined
  if (atual && !atual.archived && atual.card?.etapa === etapa.id) {
    // Voltou para Fazendo (ex.: o Paulo não aprovou): o mesmo worker continua, com o que já sabe.
    if (conversations.isBusy(atual.id)) return `O worker "${atual.title}" já está trabalhando.`
    await conversations.post(
      atual.id,
      { role: 'aviso', text: 'O card voltou para Fazendo' },
      `[Painel] O card "${t.titulo}" voltou para Fazendo.${t.conflito ? ' Ainda há conflito ao juntar na base.' : ''} ` +
        'Continue o trabalho desta etapa (o Paulo pode ter escrito aqui o que falta) e, ao terminar, atualize o resumo e mova o card para Validação com meu_card.'
    )
    return `O worker "${atual.title}" continua no card.`
  }
  const profile = requireProfile(p.profileId)
  const w: StoredConversation = {
    id: newId(),
    profileId: p.profileId,
    projectId: p.id,
    title: `${etapa.nome}: ${t.titulo}`.slice(0, 80),
    autoTitle: false,
    status: 'parado',
    configDir: accounts.configDirFor(profile),
    card: { tarefaId: t.id, etapa: etapa.id },
    createdAt: Date.now()
  }
  store.state.conversations.push(w)
  let agent: AgentInfo | undefined
  try {
    if (etapa.agente) {
      agent = findAgent(agentsFor(w), etapa.agente)
      if (!agent) throw new Error(`Não achei o agente "${etapa.agente}" da etapa ${etapa.nome}. Confira em Configurações do projeto.`)
    }
    if (etapa.modelo) {
      // Sem a lista (conta desconectada, Claude Code lento): vai o nome como está ("sonnet" é um apelido válido).
      const lista = await models.list(convConfigDir(w)).catch(() => undefined)
      const m = lista?.length ? matchModel(lista, etapa.modelo) : undefined
      if (lista?.length && !m) throw new Error(`Não achei o modelo "${etapa.modelo}" da etapa ${etapa.nome}. Confira em Configurações do projeto.`)
      w.model = m?.value ?? etapa.modelo
    } else if (agent?.model) w.model = agent.model
    w.agent = agent?.name
    const pastas = p.pastas.map(expandHome).filter((x) => existsSync(x))
    // Sempre numa cópia isolada (num repositório), saindo da base do card: o merge volta para ela.
    conversations.assignFolders(w, pastas, baseDo(p, t))
  } catch (e) {
    store.state.conversations = store.state.conversations.filter((c) => c.id !== w.id)
    throw e
  }
  t.workerId = w.id
  t.atualizadoEm = Date.now()
  store.save()
  emit({ type: 'profiles.changed' })
  // O arquivo do card, visto de dentro da cópia do worker (ela sai da base, onde o arquivo foi juntado).
  const arquivo = t.arquivo ? mapearCaminho(t.arquivo, (w.copias ?? []).map((c) => ({ path: c.original, original: c.path }))) : undefined
  await conversations.post(
    w.id,
    { role: 'worker', text: `Card do Painel · etapa ${etapa.nome}`, detail: t.titulo },
    promptDoCard({ ...t, arquivo, base: baseDo(p, t) }, etapa, p.name)
  )
  return `Worker "${w.title}" aberto${agent ? ` com o agente ${agent.name}` : ''}${w.copias?.length ? ` (branch ${w.copias[0].branch})` : ''}.`
}

type Juntou = { ok: true; detalhe: string } | { conflito: true; arquivos: string[] } | { erro: string }

/** Junta a branch do worker na base (merge local, sem push), apaga a cópia e arquiva sem memória. */
function juntarEArquivar(w: StoredConversation, base: string, t?: Tarefa): Juntou {
  if (conversations.isBusy(w.id)) return { erro: `O worker "${w.title}" ainda está trabalhando. Espere terminar ou interrompa.` }
  const detalhes: string[] = []
  for (const copy of w.copias ?? []) {
    const r = mergeCopy(copy, base, `card: ${t?.titulo ?? w.title}`)
    if ('conflito' in r) return r
    if ('erro' in r) return r
    detalhes.push(`${basename(copy.original)}: ${r.detalhe}`)
  }
  if (t?.arquivo) t.arquivo = mapearCaminho(t.arquivo, w.copias ?? [])
  for (const copy of w.copias ?? []) {
    removeCopy(copy)
    deleteMergedBranch(copy, base)
  }
  w.copias = undefined
  const detalhe = detalhes.join(' ') || 'Sem cópia isolada: nada para juntar.'
  conversations.archiveQuiet(w.id, `Encerrado pelo Painel, sem memória (o resumo do card é a memória). ${detalhe}`)
  return { ok: true, detalhe }
}

function lerArquivo(caminho: string | undefined): string | undefined {
  if (!caminho) return undefined
  try {
    return readFileSync(caminho, 'utf8')
  } catch {
    return undefined
  }
}

/** Conflito ao juntar: o card volta para Validação marcado e o worker é avisado para resolver. */
function marcarConflito(p: StoredProject, w: StoredConversation, id: string, arquivos: string[]): string {
  const data = painelData(p.id)
  data.tarefas = moverTarefa(data.tarefas, id, 'validacao')
  const t = tarefaPorId(data, id)
  t.conflito = true
  t.atualizadoEm = Date.now()
  const base = baseDo(p, t)
  anotarNovidade(data, `Card "${t.titulo}": conflito ao juntar na ${base}${arquivos.length ? ` (${arquivos.join(', ')})` : ''}; voltou para Validação e o worker foi avisado.`)
  conversations
    .post(w.id, { role: 'aviso', text: `Conflito ao juntar na ${base}` }, promptDeConflito(w.copias?.[0]?.branch ?? '', base, arquivos))
    .catch((e) => log('[painel] não consegui avisar o worker do conflito', w.id, e))
  return `Conflito ao juntar na ${base}${arquivos.length ? ` (${arquivos.join(', ')})` : ''}: o card voltou para Validação e o worker foi avisado.`
}

/** Aprovar (→ Pronto): junta o trabalho; passa para a próxima etapa ou fica em Pronto; a spec vira cards de task. */
async function aprovarCard(p: StoredProject, id: string, posicao?: number): Promise<string> {
  const data = painelData(p.id)
  let t = tarefaPorId(data, id)
  const w = t.workerId ? store.conversation(t.workerId) : undefined
  // Lê a spec antes de juntar: depois a cópia some e a base pode não estar aberta em nenhuma pasta.
  const md = lerArquivo(t.arquivo)
  let juntou = ''
  if (w && !w.archived) {
    const r = juntarEArquivar(w, baseDo(p, t), t)
    if ('conflito' in r) return marcarConflito(p, w, id, r.arquivos)
    if ('erro' in r) throw new Error(`${r.erro} O card ficou onde estava.`)
    juntou = ` ${r.detalhe}`
  }
  t.conflito = undefined
  const etapaAntes = nomeEtapa(p, t.etapa)
  const a = aprovar(etapasDo(p), t.etapa)
  const tasks = md !== undefined && !t.origem && !t.dividido ? dividirEmTasks(p, t, md) : 0
  t = tarefaPorId(data, id)
  let aviso: string
  // Spec que já virou cards de task terminou o papel dela: fica em Pronto.
  if (a.tipo === 'proxima' && tasks === 0 && !t.dividido) {
    t.etapa = a.etapa.id
    t.workerId = undefined
    data.tarefas = moverTarefa(data.tarefas, id, 'afazer')
    aviso = `Aprovado (${etapaAntes}): o card passou para a etapa ${a.etapa.nome}, em A fazer.`
  } else {
    data.tarefas = moverTarefa(data.tarefas, id, 'pronto', posicao)
    aviso =
      tasks === 'haiku'
        ? `Aprovado (${etapaAntes}): lendo as tasks da spec para virarem cards.`
        : tasks
          ? `Aprovado (${etapaAntes}): ${tasks} ${tasks === 1 ? 'task virou card' : 'tasks viraram cards'} em A fazer.`
          : `Aprovado (${etapaAntes}): etapa final, card em Pronto.`
  }
  tarefaPorId(data, id).atualizadoEm = Date.now()
  anotarNovidade(data, `Card "${t.titulo}": ${aviso}${juntou}`)
  return `${aviso}${juntou}`
}

/**
 * Tasks da spec viram cards (etapa seguinte, A fazer), sem duplicar. Formato fora do padrão:
 * o Haiku extrai em segundo plano ('haiku'). Devolve quantos cards criou.
 */
function dividirEmTasks(p: StoredProject, spec: Tarefa, md: string): number | 'haiku' {
  const etapa = etapaDasTasks(etapasDo(p), spec.etapa)
  if (!etapa) return 0
  const { secao, tasks } = lerTasks(md)
  if (!secao) return 0
  if (tasks.length) return criarCardsDeTasks(p, spec.id, etapa, tasks)
  const texto = secaoTasks(md)
  if (!texto) return 0
  const configDir = accounts.configDirFor(requireProfile(p.profileId))
  spec.dividido = true
  void placer.tasks(configDir, texto).then((lista) => {
    const n = criarCardsDeTasks(p, spec.id, etapa, lista)
    const data = painelData(p.id)
    const t = data.tarefas.find((x) => x.id === spec.id)
    anotarNovidade(data, n ? `Spec "${t?.titulo ?? ''}": ${n} tasks viraram cards em A fazer.` : `Spec "${t?.titulo ?? ''}": não consegui ler as tasks da seção; crie os cards à mão.`)
    painelChanged(p.id)
  })
  return 'haiku'
}

function criarCardsDeTasks(p: StoredProject, specId: string, etapa: Etapa, tasks: TaskDaSpec[]): number {
  const data = painelData(p.id)
  const spec = data.tarefas.find((x) => x.id === specId)
  if (!spec) return 0
  const novas = tasksNovas(tasks, specId, data.tarefas.map((x) => x.origem ?? ''))
  for (const k of novas)
    data.tarefas.push({
      id: newId(),
      titulo: limparTitulo(`${k.id} · ${k.titulo}`),
      resumo: limparResumo(k.detalhe),
      coluna: 'afazer',
      atualizadoEm: Date.now(),
      etapa: etapa.id,
      arquivo: spec.arquivo,
      ...(spec.base ? { base: spec.base } : {}),
      origem: origemDaTask(specId, k.id),
      assunto: spec.titulo
    })
  spec.dividido = true
  return novas.length
}

// ---------- comandos rápidos da caixa de texto (SPEC 17b, item 4): o motor executa, sem modelo ----------

/** Mensagem local (sem Claude): o que o Paulo escreveu e a resposta do app. */
function conversaLocal(convId: string, paulo: string, resposta: string): void {
  const list = store.getMessages(convId)
  const [titulo, ...resto] = resposta.split('\n')
  const msgs = [
    { id: newId(), at: Date.now(), role: 'paulo' as const, text: paulo },
    { id: newId(), at: Date.now(), role: 'aviso' as const, text: titulo, ...(resto.length ? { detail: resto.join('\n') } : {}) }
  ]
  for (const m of msgs) {
    list.push(m)
    emit({ type: 'message.added', conversationId: convId, message: m })
  }
  store.saveMessages(convId)
}

async function executarComando(conv: StoredConversation, cmd: Comando): Promise<string> {
  if (cmd.tipo === 'ajuda') return `Comandos rápidos\n${AJUDA_COMANDOS}`
  if (cmd.tipo === 'erro') return cmd.mensagem
  const p = store.project(conv.projectId)
  if (!p || p.fixed) return 'Conversas rápidas não têm Painel.'
  const data = painelData(p.id)
  try {
    switch (cmd.tipo) {
      case 'painel': {
        const v = viewPainel(p.id)
        const linhas = v.colunas
          .filter((c) => c.cards.length)
          .map((c) => `${c.nome} (${c.cards.length}):\n${c.cards.map((k) => `  ${k.tipo === 'worker' ? 'worker' : k.id.slice(0, 8)} · ${k.titulo}${k.etapa ? ` [${k.etapa.nome}]` : ''}`).join('\n')}`)
        return `Painel do projeto ${p.name}\n${linhas.join('\n') || '(vazio)'}`
      }
      case 'card': {
        const t: Tarefa = { id: newId(), titulo: limparTitulo(cmd.titulo), coluna: 'afazer', atualizadoEm: Date.now(), porPaulo: Date.now(), ...(etapasDo(p)[0] ? { etapa: etapasDo(p)[0].id } : {}) }
        data.tarefas.push(t)
        painelChanged(p.id)
        return `Card criado em A fazer (${t.id.slice(0, 8)}): ${t.titulo}`
      }
      case 'nota': {
        data.notas = data.notas ? `${data.notas}\n${cmd.texto}` : cmd.texto
        painelChanged(p.id)
        return 'Nota acrescentada às notas do Painel.'
      }
      case 'mover':
      case 'aprovar': {
        const r = acharCard(data.tarefas, cmd.ref)
        if ('erro' in r) return r.erro
        const col: Coluna = cmd.tipo === 'aprovar' ? 'pronto' : cmd.coluna
        if (cmd.tipo === 'aprovar' && r.tarefa.coluna !== 'validacao') return `O card "${r.tarefa.titulo}" está em ${COLUNA_NOME[r.tarefa.coluna]}; só dá para aprovar o que está em Validação.`
        if (r.tarefa.coluna === col) return `O card "${r.tarefa.titulo}" já está em ${COLUNA_NOME[col]}.`
        r.tarefa.porPaulo = Date.now()
        const aviso = await moverCard(p, r.tarefa.id, col)
        painelChanged(p.id)
        return `Card "${r.tarefa.titulo}" agora em ${COLUNA_NOME[tarefaPorId(data, r.tarefa.id).coluna]}.${aviso ? `\n${aviso}` : ''}`
      }
    }
  } catch (e) {
    return e instanceof Error ? e.message : String(e)
  }
}

/**
 * O Paulo (ou o próprio worker, com "pronto, acabamos") fecha o worker do card: sem memória;
 * junta o trabalho na base. Conflito: não fecha; o card volta para Validação e o worker é avisado.
 * Erro no merge (ex.: base não existe): devolve o risco e o Paulo escolhe apagar ou manter a cópia.
 */
async function fecharWorkerDoCard(w: StoredConversation, choice?: 'apagar' | 'manter'): Promise<{ risks: string[] } | { done: true }> {
  const ctx = cardDoWorker(w)
  const p = ctx?.p ?? requireProject(w.projectId)
  if (choice === 'manter' || choice === 'apagar') {
    if (conversations.isBusy(w.id)) throw new Error(`O worker "${w.title}" ainda está trabalhando.`)
    if (choice === 'apagar') for (const copy of w.copias ?? []) removeCopy(copy)
    const onde = w.copias?.map((c) => c.path).join(', ')
    if (choice === 'apagar') w.copias = undefined
    conversations.archiveQuiet(w.id, choice === 'manter' && onde ? `Encerrado sem juntar; a cópia ficou em ${onde}.` : 'Encerrado sem juntar; a cópia foi apagada.')
    if (ctx) anotarNovidade(ctx.data, `Card "${ctx.t.titulo}": o Paulo fechou o worker sem juntar o trabalho.`)
    if (!p.fixed) painelChanged(p.id)
    return { done: true }
  }
  const r = juntarEArquivar(w, baseDo(p, ctx?.t), ctx?.t)
  if ('conflito' in r) {
    if (!ctx) throw new Error(`Conflito ao juntar na ${baseDo(p)} (${r.arquivos.join(', ')}). Nada foi juntado; resolva no worker antes de fechar.`)
    const msg = marcarConflito(p, w, ctx.t.id, r.arquivos)
    painelChanged(p.id)
    throw new Error(msg)
  }
  if ('erro' in r) return { risks: [r.erro] }
  if (ctx) anotarNovidade(painelData(p.id), `Card "${ctx.t.titulo}": worker fechado. ${r.detalhe}`)
  painelChanged(p.id)
  return { done: true }
}

/** Fim de uma resposta do worker do card: o card recebe o resumo e vai para Validação. */
function cardWorkerDone(w: StoredConversation, text: string): void {
  const ctx = cardDoWorker(w)
  if (!ctx) return
  const { p, data } = ctx
  let t = ctx.t
  if (!w.card!.resumiu) t.resumo = limparResumo(oneLine(text, 240))
  w.card!.resumiu = undefined
  if (t.coluna === 'fazendo') {
    data.tarefas = moverTarefa(data.tarefas, t.id, 'validacao')
    t = tarefaPorId(data, t.id)
  }
  const copia = w.copias?.[0]
  const commits = copia ? commitsAhead(copia) : 0
  if (commits) t.resumo = comFatos(t.resumo, fatosDoCard({ commits }))
  t.atualizadoEm = Date.now()
  anotarNovidade(data, `Card "${t.titulo}" (${nomeEtapa(p, t.etapa)}) em ${COLUNA_NOME[t.coluna]}: ${t.resumo ?? 'sem resumo'}`)
  painelChanged(p.id)
  if (copia && commits) void prAberto(copia.original, copia.branch).then((pr) => {
    if (!pr) return
    const atual = painelData(p.id).tarefas.find((x) => x.id === t.id)
    if (!atual) return
    atual.resumo = comFatos(atual.resumo, fatosDoCard({ commits, pr }))
    atual.atualizadoEm = Date.now()
    // PR aberto é um fato como o commit: o card que ainda estava em Fazendo passa para Validação.
    const col = colunaPorFato('pr', atual.coluna)
    if (col) painelData(p.id).tarefas = moverTarefa(painelData(p.id).tarefas, atual.id, col)
    anotarNovidade(painelData(p.id), `Card "${atual.titulo}": PR #${pr.numero} aberto${pr.url ? ` (${pr.url})` : ''}.`)
    painelChanged(p.id)
  })
}

/** PR aberto para a branch (pelo `gh`, no máximo 8 s; sem `gh`, sem login ou sem remoto: nada). */
function prAberto(pasta: string, branch: string): Promise<{ numero: number; url?: string } | undefined> {
  return new Promise((resolve) => {
    execFile('gh', ['pr', 'list', '--head', branch, '--state', 'open', '--json', 'number,url', '--limit', '1'], { cwd: pasta, timeout: 8000 }, (err, out) => {
      if (err) return resolve(undefined)
      try {
        const [pr] = JSON.parse(String(out)) as { number: number; url?: string }[]
        resolve(pr ? { numero: pr.number, url: pr.url } : undefined)
      } catch {
        resolve(undefined)
      }
    })
  })
}

/** O worker de um card voltou a trabalhar (ex.: o Paulo respondeu a ele): o card volta para Fazendo. */
function cardStatusChanged(w: StoredConversation, _de: string, para: string): void {
  if (para !== 'trabalhando' || !w.card) return
  const ctx = cardDoWorker(w)
  if (!ctx) return
  const col = colunaPorFato('comecou', ctx.t.coluna)
  if (!col) return
  ctx.data.tarefas = moverTarefa(ctx.data.tarefas, ctx.t.id, col)
  tarefaPorId(ctx.data, ctx.t.id).atualizadoEm = Date.now()
  anotarNovidade(ctx.data, `Card "${ctx.t.titulo}": o worker voltou a trabalhar; o card foi para ${COLUNA_NOME[col]}.`)
  painelChanged(ctx.p.id)
}

/** Ferramenta meu_card: o worker mexe no próprio card (coluna, resumo, arquivo .md). */
function meuCard(conversationId: string, input: { coluna?: string; resumo?: string; arquivo?: string }): string {
  const w = requireConversation(conversationId)
  const ctx = cardDoWorker(w)
  if (!ctx) throw new Error('O card deste worker não existe mais (o Paulo pode ter excluído).')
  const { p, data } = ctx
  const feito: string[] = []
  const t = ctx.t
  if (input.resumo !== undefined) {
    t.resumo = limparResumo(input.resumo.slice(0, 400))
    w.card!.resumiu = true
    feito.push('resumo atualizado')
  }
  if (input.arquivo?.trim()) {
    const raw = expandHome(input.arquivo.trim())
    const full = isAbsolute(raw) ? raw : resolvePath(w.cwd ?? '', raw)
    if (!/\.(md|markdown)$/i.test(full)) throw new Error('Ligue um arquivo .md.')
    if (!existsSync(full)) throw new Error(`O arquivo ${full} não existe (crie antes de ligar).`)
    const dentro = [w.cwd, ...(w.extraDirs ?? [])].some((d) => d && (full === d || full.startsWith(`${d}/`)))
    if (!dentro) throw new Error('O arquivo precisa estar na sua pasta de trabalho.')
    t.arquivo = full
    feito.push(`arquivo ligado (${basename(full)})`)
  }
  if (input.coluna?.trim()) {
    const col = parseColuna(input.coluna)
    if (col === 'pronto') throw new Error('Só o Paulo aprova (Validação → Pronto). Mova para Validação.')
    if (col !== t.coluna) {
      data.tarefas = moverTarefa(data.tarefas, t.id, col)
      feito.push(`movido para ${COLUNA_NOME[col]}`)
    }
  }
  tarefaPorId(data, t.id).atualizadoEm = Date.now()
  painelChanged(p.id)
  return feito.length ? `Card "${t.titulo}": ${feito.join(', ')}.` : 'Nada mudou no card.'
}

/**
 * Conversa principal (SPEC 17b, 2a): junto com a mensagem do Paulo vai o estado do Painel e as
 * novidades dos cards desde a última vez, só se algo mudou. Nunca o texto inteiro dos workers.
 */
function painelContexto(conv: StoredConversation): string | undefined {
  if (conv.parentId || conv.card || conv.automatico) return undefined
  const p = store.project(conv.projectId)
  if (!p || p.fixed) return undefined
  const data = painelData(p.id)
  const visto = conv.painelVisto ?? 0
  conv.painelVisto = Date.now()
  store.save()
  if (data.atualizadoEm <= visto) return undefined
  const v = buildPainel(data, workerInfos(p.id), etapasDo(p), ligadosDo(data))
  const novas = novidadesDesde(data, visto).map((n) => n.texto)
  if (!v.colunas.some((c) => c.cards.length) && !novas.length) return undefined
  return resumoDoPainel(
    v.colunas.map((c) => ({
      nome: c.nome,
      cards: c.cards.map((k) => ({
        id: k.tipo === 'worker' ? `worker ${k.worker!.conversaId}` : k.id,
        titulo: k.titulo,
        etapa: k.etapa?.nome,
        worker: k.ligado ? k.ligado.status : undefined,
        resumo: k.resumo,
        conflito: k.conflito,
        assunto: k.assunto
      }))
    })),
    novas
  )
}

/**
 * "+" do perfil: o Claude decide pela primeira mensagem onde a conversa fica e ela já é enviada.
 * `card`: conversa sobre um card do Jira (decide pelo resumo; "ação rápida" vira frente nova com a chave).
 */
async function startFromProfile(
  profile: StoredProfile,
  text: string,
  attachmentIds: string[],
  card?: { resumo: string; nomeFrente: string; titulo: string }
): Promise<StartResult> {
  if (accounts.isConnected(profile) === false)
    throw new HttpError(
      409,
      `A conta do Claude do perfil ${profile.name} não está conectada. Abra o perfil (clique no nome dele, no topo da lateral) e conecte a conta.`
    )
  const configDir = accounts.configDirFor(profile)
  const decideText = card?.resumo ?? text
  const d = decideText.trim()
    ? await placer.decide(profile, configDir, decideText)
    : { destino: 'conversas' as const, pastas: [] as string[], titulo: undefined }
  let project: StoredProject
  let kind: 'existente' | 'novo' | 'conversas'
  const existing = d.destino === 'existente' && d.projetoId ? store.project(d.projetoId) : undefined
  if (existing) {
    project = existing
    kind = 'existente'
  } else if ((d.destino === 'novo' && 'nome' in d && d.nome) || card) {
    // Card do Jira nunca fica em "Conversas": sem frente que sirva, nasce uma com a chave do card.
    project = newProject(profile, card ? card.nomeFrente : (d as { nome: string }).nome)
    kind = 'novo'
  } else {
    project = store.conversasProject(profile.id)
    kind = 'conversas'
  }
  const conv = newConversation(project, profile)
  if (kind === 'novo') project.createdFor = conv.id
  conv.placement = { kind }
  conv.title = card?.titulo ?? d.titulo ?? provisionalTitle(text || 'Nova conversa')
  conv.autoTitle = false
  if (!project.fixed) {
    const pastas = d.pastas.length ? d.pastas : project.pastas.map(expandHome).filter((p) => existsSync(p))
    conversations.assignFolders(conv, pastas)
    addFolders(project, pastas)
  } else conversations.assignFolders(conv, [])
  store.save()
  emit({ type: 'profiles.changed' })
  try {
    await conversations.send(conv.id, text, attachmentIds)
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e))
  }
  return {
    conversation: viewConversation(conv, project),
    projectId: project.id,
    projectName: project.name,
    placement: conv.placement!
  }
}

// ---------- Configurações do Claude (SPEC seção 17, etapa 11) ----------

const claudeCli = new ClaudeCli(processRunner(process.env.PAULOOZA_CLAUDE || bundledClaudePath() || 'claude', env))
const teams = new Map<string, TeamRepo>()
/** Cópia local do repositório de skills do time configurado no perfil (sem configuração, sem destino Time). */
function teamFor(profile: StoredProfile): TeamRepo | undefined {
  if (!profile.repoTime) return undefined
  let t = teams.get(profile.repoTime)
  if (!t) teams.set(profile.repoTime, (t = new TeamRepo(DATA_DIR, profile.repoTime)))
  return t
}
// Antes o repositório do time era fixo no código: quem já tinha a cópia local passa a tê-lo no perfil.
{
  const legado = legacyTeamRepo(DATA_DIR)
  const trabalho = store.profile('trabalho')
  if (legado && trabalho && trabalho.repoTime === undefined && !store.state.profiles.some((p) => p.repoTime)) {
    trabalho.repoTime = legado
    store.save()
  }
}
const claudeCfg = new ClaudeConfigService({ dataDir: DATA_DIR, cli: claudeCli, log })
for (const p of store.state.profiles) claudeCfg.trash(p.id).purge()

/** O que a tela "Claude" precisa saber do perfil. */
function claudeCtx(profile: StoredProfile): ProfileCtx {
  const configDir = accounts.configDirFor(profile)
  const pastas = new Set<string>()
  for (const pr of store.state.projects)
    if (pr.profileId === profile.id && !pr.fixed)
      for (const p of pr.pastas) {
        const full = expandHome(p)
        if (existsSync(full)) pastas.add(full)
      }
  const appMcps = [{ name: 'paulooza', description: 'Ferramentas do app: lembretes, mover, renomear, encerrar, memória, workers e Painel.', detalhe: 'interno · em toda conversa' }]
  if (profile.id === JIRA_PROFILE && store.state.jira)
    appMcps.push({ name: JIRA_SERVER, description: `Jira (${store.state.jira.site}) pelo MCP oficial da Atlassian; o login fica no Keychain do app.`, detalhe: 'interno · conversas do Trabalho' })
  return {
    id: profile.id,
    name: profile.name,
    configDir: configDir || macClaudeDir(),
    somenteLeitura: configDir
      ? undefined
      : 'Este perfil usa a conta já logada neste Mac (~/.claude). O Paulooza não altera o Claude Code do Mac; para gerenciar por aqui, use uma conta só deste perfil.',
    pastasProjeto: [...pastas],
    roots: profile.roots,
    appMcps,
    time: teamFor(profile)
  }
}

async function teamDraft(team: TeamRepo, strict = false): Promise<Awaited<ReturnType<TeamRepo['draft']>>> {
  try {
    return await team.draft()
  } catch (e) {
    if (strict) throw e
    log('[claude] não consegui ler o envio do time', e)
    return null
  }
}

const KIND_LABEL = { skill: 'skill', agente: 'agente', comando: 'comando' } as const

/** "Criar com o Claude": conversa em Conversas, rodando já na pasta onde o item vai morar. */
async function createWithClaude(
  profile: StoredProfile,
  ctx: ProfileCtx,
  body: { kind?: 'skill' | 'agente' | 'comando'; pedido?: string; destino?: ClaudeDestino }
): Promise<StartResult> {
  const kind = body.kind && body.kind in KIND_LABEL ? body.kind : 'skill'
  const pedido = String(body.pedido ?? '').trim()
  if (!pedido) throw new HttpError(400, `Conte o que ${kind === 'agente' ? 'o agente' : kind === 'skill' ? 'a skill' : 'o comando'} deve fazer.`)
  if (accounts.isConnected(profile) === false)
    throw new HttpError(409, `A conta do Claude do perfil ${profile.name} não está conectada.`)
  const destino = body.destino ?? { tipo: 'perfil' }
  const alvo = await claudeCfg.createTarget(ctx, kind, destino, '')
  const project = store.conversasProject(profile.id)
  const conv = newConversation(project, profile)
  conv.title = `Criar ${KIND_LABEL[kind]}: ${provisionalTitle(pedido).slice(0, 48)}`
  conv.autoTitle = false
  conv.placement = { kind: 'conversas' }
  // Roda direto na pasta de destino: escrever ali não pede permissão.
  conv.cwd = alvo.pasta
  conv.extraDirs = []
  store.save()
  emit({ type: 'profiles.changed' })
  const onde =
    destino.tipo === 'time'
      ? `no repositório do time (${alvo.pasta}, cópia local do ${ctx.time?.repo}): crie skills/<nome>/SKILL.md e registre a skill no catalog.json (array "skills": { "name", "title", "description", "credentials": [], "tools": [] }). Sem dados pessoais (caminhos absolutos, e-mails, tokens). NÃO faça commit nem push: o Paulooza mostra o diff ao Paulo e só envia com a confirmação dele.`
      : kind === 'skill'
        ? `na pasta ${alvo.pasta}: crie <nome>/SKILL.md (nome em minúsculas com hífens; frontmatter com name igual ao nome da pasta e description entre aspas dizendo o que faz e QUANDO usar), com arquivos de apoio na mesma pasta se precisar.`
        : kind === 'agente'
          ? `na pasta ${alvo.pasta}: crie <nome>.md com frontmatter (name, description dizendo quando usar, tools opcional, model opcional) e o prompt do agente no corpo.`
          : `na pasta ${alvo.pasta}: crie <nome>.md com frontmatter (description) e as instruções do comando no corpo.`
  const text =
    `Quero criar ${kind === 'agente' ? 'um agente' : kind === 'skill' ? 'uma skill' : 'um comando'} do Claude Code para o perfil ${profile.name}.\n\n` +
    `O que deve fazer: ${pedido}\n\n` +
    `Escreva ${onde}\n` +
    `Antes de escrever, me faça no máximo duas perguntas se faltar algo importante; senão, escreva direto e me mostre o resultado em poucas linhas. ` +
    `Textos em português do Brasil. Nunca coloque credenciais nem tokens no arquivo. Depois de pronto, o item aparece na tela Claude do perfil e vale para conversas novas.`
  try {
    await conversations.send(conv.id, text, [])
  } catch (e) {
    throw new HttpError(400, e instanceof Error ? e.message : String(e))
  }
  return { conversation: viewConversation(conv, project), projectId: project.id, projectName: project.name, placement: conv.placement }
}

// ---------- Painel do Jira (SPEC seção 15, perfil Trabalho) ----------

const JIRA_PROFILE = 'trabalho'
const JIRA_FAKE = process.env.PAULOOZA_JIRA_FAKE === '1' // só testes e capturas: cards inventados
const jiraTools: JiraTools & Partial<Pick<AtlassianMcp, 'login' | 'logout' | 'hasCredentials' | 'close'>> = JIRA_FAKE
  ? new FakeJiraTools()
  : new AtlassianMcp(new KeychainSecret(KEYCHAIN_SERVICE, 'atlassian-mcp'), { log })
const jira = new JiraService(jiraTools)
let jiraLogin: { abort: AbortController; link?: string } | undefined
let jiraErro: string | undefined
let jiraCache: { at: number; board: JiraBoard; filtro: string } | undefined
let listenPort = 0

function jiraSite(): JiraSite {
  const j = store.state.jira
  if (!j) throw new HttpError(409, 'O Jira não está conectado. Conecte na tela do perfil Trabalho.')
  return j
}

function jiraStatus(): JiraStatus {
  const j = store.state.jira
  return {
    conectado: !!j,
    conectando: !!jiraLogin,
    linkLogin: jiraLogin?.link,
    site: j?.site,
    siteUrl: j?.siteUrl,
    usuario: j?.usuario,
    email: j?.email,
    projetos: j?.projetos ?? [],
    erro: jiraErro
  }
}

function jiraChanged(): void {
  jiraCache = undefined
  emit({ type: 'jira.changed' })
}

/** Erro do Jira para a tela; acesso vencido desconecta (a tela volta a mostrar "Conectar Jira"). */
function jiraFail(e: unknown): never {
  if (e instanceof HttpError) throw e
  if (e instanceof NeedsLoginError) {
    if (store.state.jira) {
      store.state.jira = undefined
      store.save()
    }
    jiraErro = e.message
    jiraChanged()
    throw new HttpError(401, e.message)
  }
  throw new HttpError(502, e instanceof Error ? e.message : String(e))
}

async function jiraConnect(): Promise<void> {
  if (jiraLogin) return
  const abort = new AbortController()
  jiraLogin = { abort }
  jiraErro = undefined
  jiraChanged()
  try {
    if (!JIRA_FAKE)
      await jiraTools.login!((url) => {
        if (jiraLogin) jiraLogin.link = url
        jiraChanged()
      }, abort.signal)
    const site = await jira.site()
    const antes = store.state.jira
    store.state.jira = {
      ...site,
      projetos: antes?.projetos ?? [],
      // O que o site já ensinou continua valendo ao reconectar no mesmo site.
      ...(antes?.cloudId === site.cloudId && antes.validadores ? { validadores: antes.validadores } : {})
    }
    store.save()
    log('[jira] conectado em', site.site)
  } catch (e) {
    if (!abort.signal.aborted) jiraErro = e instanceof Error ? e.message : String(e)
    log('[jira] login não terminou:', jiraErro ?? 'cancelado')
  } finally {
    jiraLogin = undefined
    jiraChanged()
    emit({ type: 'profiles.changed' })
  }
}

/** O Jira como MCP das conversas e workers do Trabalho (proxy local; o token OAuth fica no motor). */
function jiraMcpFor(conv: StoredConversation): Record<string, unknown> | undefined {
  if (conv.profileId !== JIRA_PROFILE || !store.state.jira || !listenPort) return undefined
  return { [JIRA_SERVER]: { type: 'http', url: `http://127.0.0.1:${listenPort}/mcp/atlassian`, headers: { authorization: `Bearer ${TOKEN}` } } }
}

async function jiraBoard(novo: boolean): Promise<JiraBoard> {
  const site = jiraSite()
  const filtro = (store.state.jira?.projetos ?? []).join(',')
  if (!novo && jiraCache && jiraCache.filtro === filtro && Date.now() - jiraCache.at < 60_000) return jiraCache.board
  try {
    const board = await jira.board(site, store.state.jira?.projetos ?? [])
    jiraCache = { at: Date.now(), board, filtro }
    if (jiraErro) {
      jiraErro = undefined
      emit({ type: 'jira.changed' })
    }
    return board
  } catch (e) {
    return jiraFail(e)
  }
}

// ---------- HTTP ----------

class HttpError extends Error {
  constructor(
    public status: number,
    message: string
  ) {
    super(message)
  }
}

function tokenOk(given: string | null | undefined): boolean {
  if (!given) return false
  const a = Buffer.from(given)
  const b = Buffer.from(TOKEN)
  return a.length === b.length && timingSafeEqual(a, b)
}

function readBody(req: IncomingMessage, limit = 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        reject(new HttpError(413, 'Arquivo grande demais.'))
        req.destroy()
      } else chunks.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

async function json<T>(req: IncomingMessage): Promise<T> {
  const raw = await readBody(req)
  return (raw.length ? JSON.parse(raw.toString('utf8')) : {}) as T
}

function send(res: ServerResponse, status: number, body?: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' })
  res.end(body === undefined ? '' : JSON.stringify(body))
}

function requireProject(id: string): StoredProject {
  const p = store.project(id)
  if (!p) throw new HttpError(404, 'Projeto não encontrado.')
  return p
}
function requireProfile(id: string): StoredProfile {
  const p = store.profile(id)
  if (!p) throw new HttpError(404, 'Perfil não encontrado.')
  return p
}
function viewProfile(p: StoredProfile): Profile {
  return viewProfiles().find((x) => x.id === p.id)!
}
/** Pasta existente, escrita com ~ quando estiver na pasta pessoal. */
function cleanFolder(raw: string): string {
  const path = raw.trim().replace(/\/+$/, '')
  if (!path) throw new HttpError(400, 'Pasta vazia.')
  const full = expandHome(path)
  if (!full.startsWith('/')) throw new HttpError(400, `Use o caminho completo: ${path}`)
  if (!existsSync(full) || !statSync(full).isDirectory()) throw new HttpError(400, `Pasta não encontrada: ${path}`)
  return collapseHome(full)
}
/** Pastas onde o editor de markdown pode abrir arquivos desta conversa (SPEC 17b, item 2b). */
function pastasDoEditor(conv: StoredConversation): string[] {
  const profile = store.profile(conv.profileId)
  return [
    ...(profile?.roots ?? []),
    ...(conv.cwd ? [conv.cwd] : []),
    ...(conv.extraDirs ?? []),
    ...(conv.copias ?? []).map((c) => c.path),
    join(store.dir, 'memoria')
  ]
}

/**
 * Caminho do editor para esta conversa. Se a cópia isolada já foi apagada (worker juntado na
 * base), o mesmo arquivo é procurado na pasta original.
 */
function caminhoDoEditor(conv: StoredConversation, caminho: string): string {
  const cwd = conv.cwd && existsSync(conv.cwd) ? conv.cwd : (conv.copias?.find((c) => c.path === conv.cwd)?.original ?? conv.cwd)
  const full = arquivoErro(() => resolverCaminho(caminho, cwd))
  if (existsSync(full)) return full
  for (const c of conv.copias ?? []) {
    const rel = relative(c.path, full)
    if (rel && !rel.startsWith('..') && !isAbsolute(rel)) return join(c.original, rel)
  }
  return full
}

function arquivoErro<T>(fn: () => T): T {
  try {
    return fn()
  } catch (e) {
    if (e instanceof ArquivoErro) throw new HttpError(e.status, e.message)
    throw e
  }
}

function requireConversation(id: string): StoredConversation {
  const c = store.conversation(id)
  if (!c) throw new HttpError(404, 'Conversa não encontrada.')
  return c
}

async function route(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  const m = req.method ?? 'GET'
  const at = (method: string, ...pattern: string[]): boolean =>
    m === method && parts.length === pattern.length && pattern.every((p, i) => p === '*' || p === parts[i])

  if (at('GET', 'saude')) return send(res, 200, { ok: true })
  if (at('GET', 'perfis')) return send(res, 200, viewProfiles())
  if (at('GET', 'ordem')) return send(res, 200, store.state.order)
  if (at('PUT', 'ordem')) {
    store.state.order = await json<SidebarOrder>(req)
    store.save()
    return send(res, 204)
  }

  if (at('POST', 'perfis', '*', 'agentes')) {
    const profile = requireProfile(parts[1])
    const conv = await criarAgente(profile, await json<AgenteInput>(req))
    return send(res, 201, viewConversation(conv, requireProject(conv.projectId)))
  }
  if (at('PATCH', 'agentes', '*')) {
    await editarAgente(requireAgente(parts[1]), await json<Partial<AgenteInput> & { ativo?: boolean }>(req))
    return send(res, 204)
  }
  if (at('POST', 'agentes', '*', 'rodar')) {
    const conv = requireAgente(parts[1])
    if (conversations.isRunning(conv.id)) throw new HttpError(409, 'O agente já está rodando.')
    await rodarAgente(conv, true)
    return send(res, 202)
  }

  if (at('PATCH', 'perfis', '*')) {
    const profile = requireProfile(parts[1])
    const body = await json<ProfileSettings>(req)
    if (body.roots !== undefined) {
      const roots = [...new Set(body.roots.map(cleanFolder))]
      if (roots.length === 0) throw new HttpError(400, 'O perfil precisa de pelo menos uma pasta-raiz.')
      profile.roots = roots
    }
    if (body.instructions !== undefined) profile.instructions = String(body.instructions)
    if (body.silencio !== undefined) profile.silencio = cleanSilencio(body.silencio)
    if (body.repoTime !== undefined) {
      const valor = String(body.repoTime ?? '').trim()
      const repo = valor ? parseTeamRepo(valor) : null
      if (valor && !repo) throw new HttpError(400, 'Repositório do time inválido: use "dono/nome" do GitHub.')
      profile.repoTime = repo ?? undefined
    }
    if (body.accountMode !== undefined) {
      if (!['app', 'padrao', 'pasta'].includes(body.accountMode)) throw new HttpError(400, 'Modo de conta inválido.')
      if (body.accountMode === 'pasta') {
        if (!body.configDir?.trim()) throw new HttpError(400, 'Escolha a pasta de configuração do Claude.')
        profile.customConfigDir = cleanFolder(body.configDir)
      }
      if (profile.accountMode !== body.accountMode) accounts.cancelLogin(profile.id)
      profile.accountMode = body.accountMode
      accounts.clearError(profile.id)
      void accounts.refresh(profile)
    }
    store.save()
    emit({ type: 'profiles.changed' })
    return send(res, 200, viewProfile(profile))
  }

  if (at('POST', 'perfis', '*', 'conta', 'verificar')) {
    const profile = requireProfile(parts[1])
    await accounts.refresh(profile)
    return send(res, 200, accounts.view(profile))
  }

  if (at('POST', 'perfis', '*', 'conta', 'entrar')) {
    const profile = requireProfile(parts[1])
    try {
      accounts.login(profile)
    } catch (e) {
      throw new HttpError(409, e instanceof Error ? e.message : String(e))
    }
    return send(res, 200, accounts.view(profile))
  }

  if (at('POST', 'perfis', '*', 'conta', 'cancelar')) {
    accounts.cancelLogin(requireProfile(parts[1]).id)
    return send(res, 204)
  }

  // ---------- Configurações do Claude (SPEC seção 17) ----------
  if (parts[0] === 'perfis' && parts[2] === 'claude') {
    const profile = requireProfile(parts[1])
    const ctx = claudeCtx(profile)
    const changed = (): void => {
      claudeCfg.invalidate(ctx.configDir)
      emit({ type: 'claude.changed', profileId: profile.id })
    }
    const guard = async <T>(fn: () => Promise<T> | T): Promise<T> => {
      try {
        return await fn()
      } catch (e) {
        if (e instanceof HttpError) throw e
        throw new HttpError(400, e instanceof Error ? e.message : String(e))
      }
    }
    if (at('GET', 'perfis', '*', 'claude'))
      return send(res, 200, await claudeCfg.view(ctx, { pendente: ctx.time ? ((await teamDraft(ctx.time)) ?? undefined) : undefined }))
    if (at('GET', 'perfis', '*', 'claude', 'item'))
      return send(res, 200, await guard(() => claudeCfg.itemText(ctx, url.searchParams.get('id') ?? '')))
    if (at('PUT', 'perfis', '*', 'claude', 'instrucoes')) {
      const { texto } = await json<{ texto?: string }>(req)
      await guard(() => claudeCfg.saveInstructions(ctx, String(texto ?? '')))
      changed()
      return send(res, 204)
    }
    if (at('GET', 'perfis', '*', 'claude', 'mac')) return send(res, 200, await guard(() => claudeCfg.macItems(ctx)))
    if (at('POST', 'perfis', '*', 'claude', 'mac', 'importar')) {
      const { ids } = await json<{ ids?: string[] | 'tudo' }>(req)
      const r = await guard(() => claudeCfg.importMac(ctx, ids === 'tudo' ? 'tudo' : Array.isArray(ids) ? ids.map(String) : []))
      log(`[claude] importados para ${profile.id}: ${r.importados.length}; erros: ${r.erros.length}`)
      changed()
      return send(res, 200, r)
    }
    if (at('POST', 'perfis', '*', 'claude', 'itens')) {
      const item = await json<NewClaudeItem>(req)
      const r = await guard(() => claudeCfg.add(ctx, item))
      changed()
      return send(res, 201, r)
    }
    if (at('POST', 'perfis', '*', 'claude', 'criar-com-claude')) {
      const body = await json<{ kind?: 'skill' | 'agente' | 'comando'; pedido?: string; destino?: ClaudeDestino }>(req)
      return send(res, 201, await guard(() => createWithClaude(profile, ctx, body)))
    }
    if (at('POST', 'perfis', '*', 'claude', 'excluir')) {
      const { id } = await json<{ id?: string }>(req)
      await guard(() => claudeCfg.remove(ctx, String(id ?? '')))
      changed()
      return send(res, 204)
    }
    if (at('POST', 'perfis', '*', 'claude', 'plugins')) {
      const { id, acao } = await json<{ id?: string; acao?: 'ativar' | 'desativar' | 'desinstalar' }>(req)
      if (!acao || !['ativar', 'desativar', 'desinstalar'].includes(acao)) throw new HttpError(400, 'Ação inválida.')
      await guard(() => claudeCfg.pluginAction(ctx, String(id ?? ''), acao))
      changed()
      return send(res, 204)
    }
    if (at('POST', 'perfis', '*', 'claude', 'repositorio')) {
      const { fonte } = await json<{ fonte?: string }>(req)
      return send(res, 200, await guard(() => claudeCfg.scanRepo(ctx, String(fonte ?? ''))))
    }
    if (at('POST', 'perfis', '*', 'claude', 'repositorio', 'instalar')) {
      const body = await json<{ token: string; plugins?: string[]; itens?: string[]; destino: ClaudeDestino }>(req)
      const r = await guard(() => claudeCfg.installRepo(ctx, body))
      changed()
      return send(res, 200, r)
    }
    if (at('GET', 'perfis', '*', 'claude', 'time')) {
      if (!ctx.time) return send(res, 200, null)
      return send(res, 200, await guard(() => teamDraft(ctx.time!, true)))
    }
    if (at('POST', 'perfis', '*', 'claude', 'time', 'enviar')) {
      if (!ctx.time) throw new HttpError(400, 'Configure o repositório do time no perfil para usar o destino Time.')
      const team = ctx.time
      const { branch, confirmo } = await json<{ branch?: string; confirmo?: boolean }>(req)
      // O push só acontece com a confirmação explícita da tela (o Paulo viu o diff).
      if (confirmo !== true) throw new HttpError(400, 'Confirme o envio depois de ver o diff.')
      if (process.env.PAULOOZA_TIME_PUSH === '0') throw new HttpError(409, 'Envio desligado neste modo de teste (PAULOOZA_TIME_PUSH=0).')
      const r = await guard(() => team.push(String(branch ?? '')))
      log(`[claude] skills enviadas ao time: ${branch}`)
      changed()
      return send(res, 200, r)
    }
    if (at('POST', 'perfis', '*', 'claude', 'time', 'descartar')) {
      if (!ctx.time) throw new HttpError(400, 'Configure o repositório do time no perfil para usar o destino Time.')
      const team = ctx.time
      await guard(() => team.discard())
      changed()
      return send(res, 204)
    }
    if (at('GET', 'perfis', '*', 'claude', 'lixeira')) return send(res, 200, claudeCfg.listTrash(ctx))
    if (at('POST', 'perfis', '*', 'claude', 'lixeira', '*', 'restaurar')) {
      await guard(() => claudeCfg.restore(ctx, parts[4]))
      changed()
      return send(res, 204)
    }
  }

  if (at('POST', 'perfis', '*', 'projetos')) {
    const profile = store.profile(parts[1])
    if (!profile) throw new HttpError(404, 'Perfil não encontrado.')
    const { name } = await json<{ name?: string }>(req)
    if (!name?.trim()) throw new HttpError(400, 'Dê um nome ao projeto.')
    const project = newProject(profile, name.trim())
    store.save()
    emit({ type: 'profiles.changed' })
    return send(res, 201, viewProject(project))
  }

  if (at('PATCH', 'projetos', '*')) {
    const project = requireProject(parts[1])
    const body = await json<ProjectSettings>(req)
    if (body.name !== undefined && !project.fixed) {
      if (!body.name.trim()) throw new HttpError(400, 'Dê um nome ao projeto.')
      project.name = body.name.trim()
    }
    if (body.pastas !== undefined && !project.fixed) {
      const roots = store.profile(project.profileId)?.roots ?? []
      const pastas = [...new Set(body.pastas.map(cleanFolder))]
      for (const p of pastas)
        if (!project.pastas.includes(p) && !insideRoots(p, roots))
          throw new HttpError(400, `${p} fica fora das pastas-raiz do perfil (${roots.join(', ')}).`)
      project.pastas = pastas
    }
    if (body.alwaysAllow !== undefined) {
      // A tela só tira regras; não cria regra nova por aqui.
      const keep = new Set(body.alwaysAllow.map((r) => `${r.tool}|${r.content ?? ''}`))
      project.alwaysAllow = project.alwaysAllow.filter((r) => keep.has(`${r.tool}|${r.content ?? ''}`))
    }
    if (body.permissionMode !== undefined) {
      if (!MODES.includes(body.permissionMode)) throw new HttpError(400, 'Modo de permissão inválido.')
      project.permissionMode = body.permissionMode
    }
    if (body.limite !== undefined) {
      try {
        project.limite = cleanLimit(body.limite)
      } catch (e) {
        throw new HttpError(400, e instanceof Error ? e.message : String(e))
      }
    }
    if (body.etapas !== undefined && !project.fixed) {
      try {
        project.etapas = body.etapas === null ? undefined : limparEtapas(body.etapas)
      } catch (e) {
        throw new HttpError(400, e instanceof Error ? e.message : String(e))
      }
      if (project.etapas && !project.etapas.length) throw new HttpError(400, 'O projeto precisa de pelo menos uma etapa.')
    }
    if (body.baseBranch !== undefined && !project.fixed) project.baseBranch = cleanBranch(body.baseBranch)
    store.save()
    emit({ type: 'profiles.changed' })
    return send(res, 200, viewProject(project))
  }

  if (at('GET', 'projetos', '*', 'painel')) {
    requireProject(parts[1])
    return send(res, 200, viewPainel(parts[1]))
  }
  // O Paulo mexe nas tarefas do Painel pela tela (sem passar pelo Claude). Cards de worker não.
  if (at('POST', 'projetos', '*', 'painel', 'tarefas')) {
    await painelCriarDaTela(parts[1], await json<PainelTelaBody>(req))
    return send(res, 201, viewPainel(parts[1]))
  }
  if (at('PATCH', 'projetos', '*', 'painel', 'tarefas', '*')) {
    await painelEditarDaTela(parts[1], parts[4], await json<PainelTelaBody>(req))
    return send(res, 200, viewPainel(parts[1]))
  }
  if (at('DELETE', 'projetos', '*', 'painel', 'tarefas', '*')) {
    painelExcluirDaTela(parts[1], parts[4])
    return send(res, 200, viewPainel(parts[1]))
  }

  if (at('POST', 'projetos', '*', 'conversas')) {
    const project = requireProject(parts[1])
    const conv = newConversation(project, requireProfile(project.profileId))
    store.save()
    emit({ type: 'profiles.changed' })
    return send(res, 201, viewConversation(conv, project))
  }

  if (at('POST', 'perfis', '*', 'conversas')) {
    // "+" do perfil: o Claude decide pela primeira mensagem onde a conversa fica.
    const profile = requireProfile(parts[1])
    const { text = '', attachmentIds = [] } = await json<{ text?: string; attachmentIds?: string[] }>(req)
    if (!text.trim() && attachmentIds.length === 0) throw new HttpError(400, 'Escreva alguma coisa.')
    return send(res, 201, await startFromProfile(profile, text, attachmentIds))
  }

  if (at('PATCH', 'conversas', '*')) {
    const conv = requireConversation(parts[1])
    const body = await json<{ title?: string; projectId?: string; index?: number; modelo?: string }>(req)
    if (body.projectId !== undefined) moveConversation(conv, requireProject(body.projectId), body.index)
    if (body.modelo !== undefined) {
      const wanted = body.modelo.trim()
      if (wanted && !(await models.list(convConfigDir(conv))).some((o) => o.value === wanted))
        throw new HttpError(400, `Modelo desconhecido: ${wanted}`)
      await conversations.setModel(conv.id, wanted || undefined)
    }
    if (body.title !== undefined) {
      if (!body.title.trim()) throw new HttpError(400, 'O título não pode ficar vazio.')
      conv.title = body.title.trim()
      conv.autoTitle = false
    }
    store.save()
    emit({ type: 'profiles.changed' })
    return send(res, 204)
  }

  if (at('POST', 'conversas', '*', 'encerrar')) {
    // "Pronto, acabamos" (SPEC seção 6).
    const conv = requireConversation(parts[1])
    const { choice } = await json<{ choice?: 'apagar' | 'manter' }>(req)
    if (choice !== undefined && choice !== 'apagar' && choice !== 'manter') throw new HttpError(400, 'Escolha inválida.')
    try {
      const r = await conversations.close(conv.id, choice)
      return send(res, 200, 'risks' in r ? { riscos: r.risks } : { encerrada: true })
    } catch (e) {
      throw new HttpError(409, e instanceof Error ? e.message : String(e))
    }
  }

  if (at('POST', 'conversas', '*', 'reabrir')) {
    // Arquivada reaberta como conversa nova, no mesmo projeto (já com a memória).
    const old = requireConversation(parts[1])
    const project =
      store.project(old.projectId) ?? store.conversasProject(old.profileId)
    const conv = newConversation(project, requireProfile(project.profileId))
    conv.title = old.title
    conv.autoTitle = false
    store.save()
    emit({ type: 'profiles.changed' })
    return send(res, 201, { conversation: viewConversation(conv, project), projectId: project.id })
  }

  if (at('GET', 'projetos', '*', 'memoria')) {
    const project = requireProject(parts[1])
    return send(res, 200, { texto: readMemory(DATA_DIR, project.id), caminho: memoryPath(DATA_DIR, project.id) })
  }

  // Editor de markdown do painel da direita (SPEC 17b, item 2b).
  if (at('GET', 'conversas', '*', 'markdown')) {
    const conv = requireConversation(parts[1])
    if (!conv.cwd || !existsSync(conv.cwd)) return send(res, 200, { pasta: conv.cwd ?? null, arquivos: [] })
    return send(res, 200, { pasta: conv.cwd, arquivos: listarMarkdown(conv.cwd) })
  }
  if (at('GET', 'arquivo')) {
    const conv = requireConversation(url.searchParams.get('conversa') ?? '')
    return send(
      res,
      200,
      arquivoErro(() => lerArquivoEditor(caminhoDoEditor(conv, url.searchParams.get('caminho') ?? ''), pastasDoEditor(conv)))
    )
  }
  if (at('PUT', 'arquivo')) {
    const body = await json<{ conversa?: string; caminho?: string; texto?: string; mtime?: number; forcar?: boolean }>(req)
    const conv = requireConversation(body.conversa ?? '')
    if (typeof body.texto !== 'string') throw new HttpError(400, 'Falta o texto.')
    return send(
      res,
      200,
      arquivoErro(() => salvarArquivo(caminhoDoEditor(conv, body.caminho ?? ''), body.texto!, body.mtime, pastasDoEditor(conv), body.forcar === true))
    )
  }

  if (at('GET', 'conversas', '*', 'mensagens')) {
    requireConversation(parts[1])
    return send(res, 200, store.getMessages(parts[1]))
  }

  if (at('POST', 'conversas', '*', 'mensagens')) {
    requireConversation(parts[1])
    const { text, attachmentIds } = await json<{ text?: string; attachmentIds?: string[] }>(req)
    const cmd = lerComando(text ?? '')
    if (cmd && !attachmentIds?.length) {
      const conv = requireConversation(parts[1])
      conversaLocal(conv.id, (text ?? '').trim(), await executarComando(conv, cmd))
      return send(res, 202)
    }
    try {
      await conversations.send(parts[1], text ?? '', attachmentIds ?? [])
    } catch (e) {
      throw new HttpError(400, e instanceof Error ? e.message : String(e))
    }
    return send(res, 202)
  }

  if (at('GET', 'perfis', '*', 'modelos')) {
    const profile = requireProfile(parts[1])
    try {
      return send(res, 200, await models.list(accounts.configDirFor(profile), url.searchParams.get('novo') === '1'))
    } catch (e) {
      throw new HttpError(502, e instanceof Error ? e.message : String(e))
    }
  }

  if (at('GET', 'perfis', '*', 'gasto')) {
    const profile = requireProfile(parts[1])
    const dias = Math.min(90, Math.max(1, Number(url.searchParams.get('dias')) || 7))
    const inicioHoje = new Date()
    inicioHoje.setHours(0, 0, 0, 0)
    const desde = inicioHoje.getTime() - (dias - 1) * 86_400_000
    return send(res, 200, resumir(gastoLog.ler(desde), profile.id, desde))
  }
  if (at('GET', 'perfis', '*', 'uso')) {
    const profile = requireProfile(parts[1])
    const fresh = url.searchParams.get('novo') === '1'
    return send(res, 200, await usage.get(accounts.configDirFor(profile), fresh ? 0 : 30_000))
  }

  if (at('DELETE', 'lembretes', '*')) {
    if (!reminders().some((r) => r.id === parts[1])) throw new HttpError(404, 'Lembrete não encontrado.')
    removeReminder(parts[1])
    clock.schedule(removeReminder)
    return send(res, 204)
  }

  if (at('POST', 'conversas', '*', 'continuar')) {
    requireConversation(parts[1])
    conversations.continueAnyway(parts[1])
    return send(res, 204)
  }

  if (at('POST', 'conversas', '*', 'interromper')) {
    requireConversation(parts[1])
    await conversations.interrupt(parts[1])
    return send(res, 204)
  }

  if (at('POST', 'conversas', '*', 'permissoes', '*')) {
    requireConversation(parts[1])
    const { decision } = await json<{ decision: PermissionDecision }>(req)
    if (!['permitir', 'permitir-sempre', 'negar'].includes(decision)) throw new HttpError(400, 'Decisão inválida.')
    try {
      conversations.answerPermission(parts[1], parts[3], decision)
    } catch (e) {
      throw new HttpError(409, e instanceof Error ? e.message : String(e))
    }
    return send(res, 204)
  }

  if (at('POST', 'conversas', '*', 'visto')) {
    requireConversation(parts[1])
    conversations.markSeen(parts[1])
    return send(res, 204)
  }

  if (at('POST', 'anexos')) {
    const mime = String(req.headers['content-type'] ?? '').split(';')[0].trim()
    const kind = MIME_OK[mime]
    if (!kind) throw new HttpError(415, 'Só imagens (PNG, JPEG, GIF, WebP) e PDFs.')
    const name = decodeURIComponent(String(req.headers['x-file-name'] ?? 'anexo')).slice(0, 200)
    const body = await readBody(req, MAX_UPLOAD)
    const attachment: Attachment = { id: newId() + newId(), name, kind, mime, size: body.length }
    writeFileSync(conversations.attachmentPath(attachment), body)
    writeFileSync(conversations.attachmentPath(attachment).replace(/\.[^.]+$/, '.json'), JSON.stringify(attachment))
    return send(res, 201, attachment)
  }

  if (at('GET', 'anexos', '*')) {
    let a: Attachment
    try {
      a = conversations.readAttachmentMeta(parts[1])
    } catch {
      throw new HttpError(404, 'Anexo não encontrado.')
    }
    const file = conversations.attachmentPath(a)
    if (!existsSync(file)) throw new HttpError(404, 'Anexo não encontrado.')
    res.writeHead(200, { 'content-type': a.mime, 'cache-control': 'private, max-age=31536000, immutable' })
    createReadStream(file).pipe(res)
    return
  }

  // ---------- Painel do Jira ----------
  if (at('POST', 'mcp', 'atlassian')) {
    if (!store.state.jira) throw new HttpError(409, 'O Jira não está conectado no Paulooza.')
    return handleJiraMcp(req, res, jiraTools, await json(req))
  }
  if (at('GET', 'jira')) return send(res, 200, jiraStatus())
  if (at('POST', 'jira', 'conectar')) {
    void jiraConnect()
    await new Promise((r) => setTimeout(r, 50))
    return send(res, 200, jiraStatus())
  }
  if (at('POST', 'jira', 'cancelar')) {
    jiraLogin?.abort.abort()
    return send(res, 204)
  }
  if (at('POST', 'jira', 'desconectar')) {
    jiraLogin?.abort.abort()
    await jiraTools.logout?.()
    store.state.jira = undefined
    jiraErro = undefined
    store.save()
    jiraChanged()
    emit({ type: 'profiles.changed' })
    return send(res, 200, jiraStatus())
  }
  if (at('PATCH', 'jira')) {
    const site = jiraSite()
    const { projetos } = await json<{ projetos?: string[] }>(req)
    if (!Array.isArray(projetos)) throw new HttpError(400, 'Diga os projetos do filtro.')
    store.state.jira = { ...site, projetos: [...new Set(projetos.map((p) => String(p).trim().toUpperCase()).filter((p) => /^[A-Z][A-Z0-9_]{0,19}$/.test(p)))] }
    store.save()
    jiraCache = undefined
    emit({ type: 'jira.changed' })
    return send(res, 200, jiraStatus())
  }
  if (at('GET', 'jira', 'quadro')) return send(res, 200, await jiraBoard(url.searchParams.get('novo') === '1'))
  if (at('GET', 'jira', 'cards', '*', 'transicoes')) {
    try {
      return send(res, 200, await jira.transitions(jiraSite(), parts[2]))
    } catch (e) {
      return jiraFail(e)
    }
  }
  if (at('POST', 'jira', 'cards', '*', 'transicoes')) {
    const { transitionId, valores } = await json<{ transitionId?: string; valores?: Record<string, string | string[]> }>(req)
    if (!transitionId) throw new HttpError(400, 'Escolha para onde mover o card.')
    let r
    try {
      r = await jira.transition(jiraSite(), parts[2], String(transitionId), valores ?? {})
    } catch (e) {
      if (e instanceof Error && /^(Preencha|.+: (use|escolha))/.test(e.message)) throw new HttpError(400, e.message)
      return jiraFail(e)
    }
    if (r.ok) {
      log('[jira] card movido', parts[2])
      jiraCache = undefined
      emit({ type: 'jira.changed' })
    }
    return send(res, 200, r)
  }
  if (at('POST', 'jira', 'cards', '*', 'conversa')) {
    const profile = requireProfile(JIRA_PROFILE)
    let ctx
    try {
      ctx = await jira.context(jiraSite(), parts[2])
    } catch (e) {
      return jiraFail(e)
    }
    const titulo = `${ctx.key} ${ctx.titulo}`.slice(0, 80)
    return send(res, 201, await startFromProfile(profile, ctx.texto, [], { resumo: ctx.resumo, nomeFrente: titulo, titulo }))
  }

  throw new HttpError(404, 'Rota não encontrada.')
}

const server = createServer((req, res) => {
  // A tela roda em file:// (app) ou localhost (dev): libera CORS, a proteção é o token.
  res.setHeader('access-control-allow-origin', '*')
  res.setHeader('access-control-allow-headers', 'authorization, content-type, x-file-name')
  res.setHeader('access-control-allow-methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  const auth = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
  // Só as miniaturas aceitam o token na URL (<img src> não manda cabeçalho).
  const queryToken = req.method === 'GET' && url.pathname.startsWith('/anexos/') ? url.searchParams.get('token') : null
  if (!tokenOk(auth) && !tokenOk(queryToken)) {
    send(res, 401, { error: 'Token inválido.' })
    return
  }
  route(req, res, url).catch((err: unknown) => {
    const status = err instanceof HttpError ? err.status : 500
    if (status === 500) log('erro', err)
    if (!res.headersSent) send(res, status, { error: err instanceof Error ? err.message : String(err) })
    else res.end()
  })
})

const wss = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1')
  if (url.pathname === '/terminal' && tokenOk(url.searchParams.get('token'))) {
    const conv = store.conversation(url.searchParams.get('conversa') ?? '')
    if (!conv || conv.archived) {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }
    const cols = Number(url.searchParams.get('cols'))
    const rows = Number(url.searchParams.get('rows'))
    const size = cols > 0 && rows > 0 ? { cols: Math.min(cols, 1000), rows: Math.min(rows, 500) } : undefined
    wss.handleUpgrade(req, socket, head, (ws) => {
      const spec = { cwd: terminalCwd(conv), configDir: conv.configDir ? expandHome(conv.configDir) : undefined }
      terminals.attach(conv.id, spec, ws, size).catch((e: unknown) => {
        log('terminal falhou', e)
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ t: 'out', d: `\r\nO terminal não abriu: ${e instanceof Error ? e.message : String(e)}\r\n` }))
        ws.close()
      })
    })
    return
  }
  if (url.pathname !== '/eventos' || !tokenOk(url.searchParams.get('token'))) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
    socket.destroy()
    return
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    sockets.add(ws)
    ws.on('close', () => sockets.delete(ws))
  })
})

conversations.restorePauses()
clock.start(removeReminder)
// Agentes automáticos: confere a cada 20 s quem tem execução vencida (também as perdidas com o app fechado: roda uma vez).
// Execução que estava no meio quando o app fechou: fecha a linha dela como interrompida.
for (const c of store.state.conversations) {
  const atual = c.automatico?.atual
  if (!atual) continue
  c.automatico!.atual = undefined
  conversations.patchMessage(c.id, atual.avisoId, { execucao: { estado: 'erro', resumo: 'interrompida: o app fechou no meio' } })
}
store.save()
const agentTimer = setInterval(() => void tickAgentes(), 20_000)
setTimeout(() => void tickAgentes(), 3000)

server.listen(PORT, '127.0.0.1', () => {
  const addr = server.address()
  const port = typeof addr === 'object' && addr ? addr.port : PORT
  listenPort = port
  process.stdout.write(`PAULOOZA_ENGINE_READY ${JSON.stringify({ port })}\n`)
  log(`ouvindo em 127.0.0.1:${port}, dados em ${DATA_DIR}`)
})

function shutdown(): void {
  clock.stop()
  clearInterval(agentTimer)
  terminals.killAll()
  conversations.stopAll()
  accounts.stopAll()
  void jiraTools.close?.()
  store.flush()
  process.exit(0)
}
process.on('SIGTERM', shutdown)
process.on('SIGINT', shutdown)
// O app fecha a entrada padrão ao sair (ou ao morrer): o motor sai junto.
process.stdin.on('end', shutdown)
process.stdin.on('error', shutdown)
process.stdin.resume()
