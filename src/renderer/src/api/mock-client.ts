// Cliente de exemplo: implementa o contrato do motor com dados fixos.
// Usado só no modo de screenshots da etapa 1 (PAULOOZA_SHOTS); o app usa o motor real.
import { PAINEL, PROFILES, messagesFor } from './mock-data'
import type { Painel, PainelColuna, PauloozaClient, Profile, SidebarOrder } from './types'

type TarefaMock = { id: string; titulo: string; resumo?: string; coluna: PainelColuna }

/** Tarefas de exemplo do Painel (na memória: o modo de exemplo não tem motor). */
const TAREFAS: Record<string, TarefaMock[]> = {}
const tarefasDe = (projectId: string): TarefaMock[] =>
  (TAREFAS[projectId] ??= [
    { id: 't1', titulo: 'Revisar textos da tela de login', coluna: 'afazer' },
    { id: 't2', titulo: 'Atualizar o client do Salesforce', resumo: 'Trocar o client antigo pelo novo em homologação.', coluna: 'afazer' },
    { id: 't3', titulo: 'Validar com o time de CRM', coluna: 'validacao' }
  ])

const SEM_MOTOR = 'Dados de exemplo: sem motor.'
const ORDER_KEY = 'paulooza.sidebar-order.v1'

function clone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T
}

export function createMockClient(): PauloozaClient {
  return {
    async listProfiles(): Promise<Profile[]> {
      return clone(PROFILES)
    },
    async getMessages(conversationId) {
      return clone(messagesFor(conversationId))
    },
    async getPainel(projectId): Promise<Painel> {
      const project = PROFILES.flatMap((p) => p.projects).find((p) => p.id === projectId)
      const cards = (project?.conversations ?? []).flatMap((c) =>
        (c.workers ?? []).map((w) => ({
          id: `w:${w.id}`,
          tipo: 'worker' as const,
          titulo: w.title,
          resumo: w.resumo,
          worker: { status: w.status, agente: w.agent, pasta: w.pasta, branch: w.branch, conversaId: w.id, parentId: c.id }
        }))
      )
      const tarefas = tarefasDe(projectId)
      const col = (id: PainelColuna, s: string[]): Painel['colunas'][number]['cards'] => [
        ...cards.filter((c) => s.includes(c.worker.status)),
        ...tarefas.filter((t) => t.coluna === id).map((t) => ({ id: t.id, tipo: 'tarefa' as const, titulo: t.titulo, resumo: t.resumo }))
      ]
      const colunas: Painel['colunas'] = [
        { id: 'afazer', nome: 'A fazer', cards: col('afazer', ['parado']) },
        { id: 'fazendo', nome: 'Fazendo', cards: col('fazendo', ['trabalhando', 'pausado']) },
        { id: 'validacao', nome: 'Validação', cards: col('validacao', ['esperando']) },
        { id: 'pronto', nome: 'Pronto', cards: col('pronto', ['concluido']) }
      ]
      return clone({ ...PAINEL, projectId, colunas })
    },
    async criarTarefaPainel(projectId, { titulo, resumo, coluna, posicao }) {
      const id = `t${Date.now()}`
      tarefasDe(projectId).push({ id, titulo: titulo.trim(), resumo: resumo?.trim() || undefined, coluna: coluna ?? 'afazer' })
      return posicao === undefined ? this.getPainel(projectId) : this.editarTarefaPainel(projectId, id, { posicao })
    },
    async editarTarefaPainel(projectId, tarefaId, m) {
      const list = tarefasDe(projectId)
      const t = list.find((x) => x.id === tarefaId)
      if (!t) throw new Error('Tarefa não encontrada.')
      if (m.titulo !== undefined) t.titulo = m.titulo.trim()
      if (m.resumo !== undefined) t.resumo = m.resumo.trim() || undefined
      if (m.coluna !== undefined || m.posicao !== undefined) {
        list.splice(list.indexOf(t), 1)
        t.coluna = m.coluna ?? t.coluna
        const na = list.filter((x) => x.coluna === t.coluna)
        const pos = Math.min(m.posicao ?? na.length, na.length)
        const at = pos < na.length ? list.indexOf(na[pos]) : na.length ? list.indexOf(na[na.length - 1]) + 1 : list.length
        list.splice(at, 0, t)
      }
      return this.getPainel(projectId)
    },
    async excluirTarefaPainel(projectId, tarefaId) {
      TAREFAS[projectId] = tarefasDe(projectId).filter((t) => t.id !== tarefaId)
      return this.getPainel(projectId)
    },
    async getSidebarOrder(): Promise<SidebarOrder> {
      try {
        const raw = localStorage.getItem(ORDER_KEY)
        if (raw) return JSON.parse(raw) as SidebarOrder
      } catch {
        /* sem armazenamento: usa a ordem padrão */
      }
      return { projects: {}, conversations: {} }
    },
    async saveSidebarOrder(order) {
      try {
        localStorage.setItem(ORDER_KEY, JSON.stringify(order))
      } catch {
        /* ignora */
      }
    },
    subscribe() {
      return () => {}
    },
    updateProfile: () => Promise.reject(new Error(SEM_MOTOR)),
    refreshAccount: () => Promise.reject(new Error(SEM_MOTOR)),
    loginAccount: () => Promise.reject(new Error(SEM_MOTOR)),
    cancelLogin: async () => {},
    startConversation: () => Promise.reject(new Error(SEM_MOTOR)),
    moveConversation: () => Promise.reject(new Error(SEM_MOTOR)),
    createProject: () => Promise.reject(new Error(SEM_MOTOR)),
    updateProject: () => Promise.reject(new Error(SEM_MOTOR)),
    createConversation: () => Promise.reject(new Error(SEM_MOTOR)),
    renameConversation: () => Promise.reject(new Error(SEM_MOTOR)),
    uploadAttachment: () => Promise.reject(new Error(SEM_MOTOR)),
    attachmentUrl: () => '',
    terminalUrl: async () => null,
    listModels: async () => [
      { value: '', nome: 'Padrão (Opus 5.5)', descricao: 'O que a conta usa sem escolha', id: 'claude-opus-5-5', outro: false },
      { value: 'opus', nome: 'Opus 5.5', descricao: 'Para trabalho complexo e o dia a dia', id: 'claude-opus-5-5', outro: false },
      { value: 'sonnet', nome: 'Sonnet 5.5', descricao: 'Mais econômico, para tarefas simples', id: 'claude-sonnet-5-5', outro: false },
      { value: 'fable', nome: 'Fable 5.2', descricao: 'Para os desafios mais difíceis e longos', id: 'claude-fable-5-2', outro: false },
      { value: 'haiku', nome: 'Haiku 5.5', descricao: 'O mais rápido, para respostas curtas', id: 'claude-haiku-5-5', outro: false }
    ],
    setModel: async () => {},
    createAgente: async () => {
      throw new Error('Dados de exemplo: agentes só com o motor ligado.')
    },
    updateAgente: async () => {},
    runAgente: async () => {},
    sendMessage: () => Promise.reject(new Error(SEM_MOTOR)),
    interrupt: async () => {},
    answerPermission: () => Promise.reject(new Error(SEM_MOTOR)),
    markSeen: async () => {},
    closeConversation: () => Promise.reject(new Error(SEM_MOTOR)),
    reopenConversation: () => Promise.reject(new Error(SEM_MOTOR)),
    getMemory: async () => ({ texto: '', caminho: '' }),
    getUsage: async () => ({ disponivel: false, lidoEm: Date.now() }),
    listMarkdown: async () => ({ pasta: '~/projetos/exemplo', arquivos: ['README.md', 'docs/spec.md'] }),
    readFile: async (_c, caminho) => ({ caminho, texto: `# ${caminho}\n\nArquivo de exemplo.\n`, mtime: 1 }),
    saveFile: async () => ({ mtime: Date.now() }),
    getGasto: async (_profileId, dias) => {
      const z = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, custo: 0 }
      return { desde: Date.now() - dias * 86_400_000, total: z, vezes: 0, porTipo: [], porItem: [], porModelo: [] }
    },
    continueAnyway: async () => {},
    cancelReminder: async () => {},
    getJira: async () => ({ conectado: false, projetos: [] }),
    connectJira: () => Promise.reject(new Error(SEM_MOTOR)),
    cancelJira: async () => {},
    disconnectJira: () => Promise.reject(new Error(SEM_MOTOR)),
    setJiraFilter: () => Promise.reject(new Error(SEM_MOTOR)),
    getJiraBoard: () => Promise.reject(new Error(SEM_MOTOR)),
    getJiraTransitions: () => Promise.reject(new Error(SEM_MOTOR)),
    transitionJira: () => Promise.reject(new Error(SEM_MOTOR)),
    openJiraConversation: () => Promise.reject(new Error(SEM_MOTOR)),
    getClaudeConfig: () => Promise.reject(new Error(SEM_MOTOR)),
    getClaudeItem: () => Promise.reject(new Error(SEM_MOTOR)),
    saveClaudeInstructions: () => Promise.reject(new Error(SEM_MOTOR)),
    listMacItems: () => Promise.reject(new Error(SEM_MOTOR)),
    importFromMac: () => Promise.reject(new Error(SEM_MOTOR)),
    addClaudeItem: () => Promise.reject(new Error(SEM_MOTOR)),
    createWithClaude: () => Promise.reject(new Error(SEM_MOTOR)),
    deleteClaudeItem: () => Promise.reject(new Error(SEM_MOTOR)),
    pluginAction: () => Promise.reject(new Error(SEM_MOTOR)),
    scanRepo: () => Promise.reject(new Error(SEM_MOTOR)),
    installFromRepo: () => Promise.reject(new Error(SEM_MOTOR)),
    getTimeDraft: async () => null,
    sendTimeDraft: () => Promise.reject(new Error(SEM_MOTOR)),
    discardTimeDraft: async () => {},
    listTrash: async () => [],
    restoreTrash: () => Promise.reject(new Error(SEM_MOTOR))
  }
}
