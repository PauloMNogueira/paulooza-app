// Contrato entre as telas e o motor do Paulooza (SPEC seção 18).
// Quem implementa: o cliente HTTP + WebSocket do motor local (engine-client.ts).
// O cliente de exemplo (mock-client.ts) segue existindo para o modo de screenshots
// da etapa 1. Os componentes só conhecem esta interface.
// O motor (src/engine) importa estes tipos também: é o mesmo contrato dos dois lados.

export type Status = 'trabalhando' | 'esperando' | 'pausado' | 'parado' | 'concluido'

export type ProfileId = 'pessoal' | 'trabalho'

/** Modo de permissão do projeto (SPEC seção 7). */
/**
 * Modo de permissão do projeto (SPEC seção 7). Padrão: 'so-arriscado' (roda direto leitura,
 * edições na pasta, git de leitura, testes, lint e build; pergunta o que é arriscado).
 */
export type PermissionMode = 'so-arriscado' | 'perguntar' | 'aceitar-edicoes' | 'liberar-tudo'
export const DEFAULT_PERMISSION_MODE: PermissionMode = 'so-arriscado'

/** Um modelo do Claude que a conta do perfil pode usar. */
export interface ModelOption {
  /** O que vai para o Claude Code ("" = padrão da conta). */
  value: string
  nome: string
  descricao: string
  /** Id completo (ex.: claude-sonnet-5-5). */
  id: string
  /** Modelos anteriores (ficam em "Outros modelos"). */
  outro: boolean
}

export interface Worker {
  id: string
  title: string
  agent: string
  /** Modelo do worker (vazio = padrão da conta). */
  modelo?: string
  status: Status
  resumo: string
  pasta: string
  branch: string
}

export interface Conversation {
  id: string
  title: string
  status: Status
  /** Quantas coisas esperam o Paulo nesta conversa. */
  pendentes?: number
  /** Para status "pausado": quando volta. */
  voltaAs?: string
  /** Nome curto da pasta onde a conversa roda. */
  pasta?: string
  /** Caminho completo da pasta onde a conversa roda. */
  cwd?: string
  /** Id da sessão do Claude Code (retomada). */
  sessionId?: string
  /** Modelo escolhido para a conversa (vazio = padrão da conta). */
  modelo?: string
  /** Onde o "+" do perfil colocou a conversa (linha "Coloquei em … · mudar"). */
  placement?: Placement
  /** Cópias isoladas (git worktree) em que a conversa roda, porque a pasta estava ocupada. */
  copias?: { pasta: string; branch: string; caminho: string }[]
  /** Quando foi encerrada pelo "Pronto, acabamos". */
  closedAt?: number
  /** Pausada pelo limite de uso do projeto (SPEC seção 8). */
  pausa?: { ate: number; motivo: string }
  /** Mensagens guardadas durante a pausa. */
  guardadas?: number
  /** Agente automático (projeto "Agentes"). */
  automatico?: AgenteInfo
  /** A novidade chegou no horário de silêncio do perfil: não notifica. */
  silenciada?: boolean
  /** Agente nomeado do Claude Code com que a conversa roda. */
  agente?: string
  /** Lembretes ativos desta conversa (SPEC seção 10). */
  lembretes?: { id: string; pedido: string; quando: string }[]
  workers?: Worker[]
  /** Worker de um card do Painel (SPEC 17b, 2a): o id do card e o nome da etapa. */
  cardId?: string
  etapaNome?: string
}

/** Resposta do "Pronto, acabamos": encerrada, ou o que se perderia (o Paulo decide). */
export type CloseResult = { encerrada: true } | { riscos: string[] }
export type CloseChoice = 'apagar' | 'manter'

/** Decisão do "+" inteligente (SPEC seção 4). */
export interface Placement {
  /** existente: frente que já existia; novo: projeto criado pela mensagem; conversas: ação rápida; movida: o Paulo mudou. */
  kind: 'existente' | 'novo' | 'conversas' | 'movida'
}

export interface Project {
  id: string
  name: string
  /** Projeto fixo "Conversas": sem pasta, sem Painel, sempre no fim. */
  fixed?: boolean
  /** Projeto fixo "Agentes" (também `fixed`): agentes automáticos, sempre no topo. */
  agentes?: boolean
  /**
   * Pastas da frente (caminhos completos), descobertas conforme o trabalho, só dentro das
   * pastas-raiz do perfil. Zero, uma ou várias. Sem pasta, a conversa roda numa pasta temporária do app.
   */
  pastas: string[]
  permissionMode?: PermissionMode
  /** Regras "Permitir sempre" guardadas neste projeto (valem nas próximas conversas). */
  alwaysAllow?: AllowRule[]
  /** Limite de uso (SPEC seção 8). Vazio = sem limite. */
  limite?: UsageLimit
  /** Etapas do fluxo pelo Painel (SPEC 17b, 2a). */
  etapas?: EtapaFluxo[]
  /** Branch base padrão onde o trabalho dos cards é juntado. */
  baseBranch?: string
  conversations: Conversation[]
  archived: Conversation[]
  /** Workers dos cards do Painel (abertos ao arrastar para Fazendo); ficam embaixo do Painel na lateral. */
  painelWorkers?: Conversation[]
}

/** Etapa do fluxo do projeto: o que o worker do card faz quando ele vai para Fazendo. */
export interface EtapaFluxo {
  id?: string
  nome: string
  /** Agente nomeado (vazio = Claude normal). */
  agente?: string
  /** Modelo (vazio = o do agente ou o padrão da conta). */
  modelo?: string
  instrucao?: string
}

/**
 * Conta do Claude de um perfil (SPEC seção 2, Perfis).
 *   app: conta própria do perfil, num CLAUDE_CONFIG_DIR dentro da pasta de dados do app (padrão);
 *   padrao: a conta já logada neste Mac (~/.claude), sem copiar nada;
 *   pasta: outro CLAUDE_CONFIG_DIR escolhido (uso avançado e testes).
 */
export type AccountMode = 'app' | 'padrao' | 'pasta'

export interface Account {
  mode: AccountMode
  /** CLAUDE_CONFIG_DIR usado. Vazio no modo "padrao". */
  configDir?: string
  /** null: ainda verificando. */
  conectada: boolean | null
  email?: string
  organizacao?: string
  plano?: string
  /** Login em andamento (o navegador foi aberto) ou o erro do último. */
  login?: { state: 'aguardando' | 'erro'; url?: string; erro?: string }
}

export interface Profile {
  id: ProfileId
  name: string
  initial: string
  /** Pastas-raiz: o app só procura pastas de projeto aqui dentro. */
  roots: string[]
  /** Instruções gerais do perfil, somadas a todas as conversas dele. */
  instructions: string
  account: Account
  projects: Project[]
  /** Horário de silêncio dos agentes automáticos (rodam, mas não notificam). */
  silencio?: Silencio
  /** Repositório de skills do time no GitHub ("dono/nome"); sem ele, não há destino Time. */
  repoTime?: string
}

/** Quando um agente automático roda (SPEC seção 16). */
export interface Agenda {
  /** A cada X minutos (5 ou mais)… */
  aCadaMin?: number
  /** …ou todo dia neste horário ("08:30"). */
  horario?: string
  /** Só de segunda a sexta. */
  diasUteis?: boolean
}

export interface Silencio {
  inicio: string
  fim: string
  fimDeSemana?: boolean
}

/** Dados de um agente automático, na conversa dele. */
export interface AgenteInfo {
  instrucoes: string
  agenda: Agenda
  /** "a cada 30 min · dias úteis" */
  agendaTexto: string
  ativo: boolean
  /** "às 14:30", "amanhã às 08:00" */
  proximo?: string
  execucoes: number
  memoria?: string
  /** Pasta onde roda (vazio = pasta temporária). */
  pasta?: string
  /** Checagem sem modelo no Jira: só acorda o Claude se algo mudou. */
  checagem?: { tipo: 'jira'; review: string[]; aprovados: string[] }
}

/** Novo agente ou edição. */
export interface AgenteInput {
  nome: string
  instrucoes: string
  agenda: Agenda
  pasta?: string
  /** Agente nomeado do Claude Code (ex.: dani). */
  agente?: string
  modelo?: string
  /** null tira a checagem. */
  checagem?: { tipo: 'jira'; review: string[]; aprovados: string[] } | null
}

export interface Attachment {
  id: string
  name: string
  kind: 'imagem' | 'pdf'
  mime: string
  size: number
}

export interface ToolCall {
  name: string
  /** Entrada da ferramenta, já resumida para leitura (ex.: o comando completo). */
  input: string
  output?: string
  isError?: boolean
  done?: boolean
}

export interface PermissionRequest {
  requestId: string
  tool: string
  state: 'pendente' | 'permitido' | 'permitido-sempre' | 'negado' | 'cancelado'
}

export interface Message {
  id?: string
  role: 'paulo' | 'claude' | 'atividade' | 'permissao' | 'worker' | 'aviso'
  /** Para "claude": markdown. Para "atividade": a linha de resumo ("Leu src/x.ts"). */
  text: string
  detail?: string
  /** O detalhe é markdown (ex.: a memória escrita no "Pronto, acabamos"). */
  detailMarkdown?: boolean
  attachments?: Attachment[]
  tool?: ToolCall
  permission?: PermissionRequest
  /** Aviso de um lembrete que tocou. */
  lembrete?: boolean
  /** Aviso que abre uma execução de agente automático (as mensagens seguintes são dela). */
  execucao?: { estado: 'rodando' | 'novidade' | 'sem-novidade' | 'erro'; resumo?: string }
  /** Texto ainda chegando. */
  streaming?: boolean
  at?: number
}

export type ChipTone = 'neutral' | 'accent' | 'attention' | 'ok' | 'fail'
export type TestStatus = 'passou' | 'falhou' | 'pendente'

/** Card do quadro: tarefa (o Paulo e o Claude criam e movem) ou worker (automático, dados do app). */
export interface PainelCard {
  id: string
  tipo: 'tarefa' | 'worker'
  titulo: string
  resumo?: string
  worker?: { status: Status; agente?: string; pasta?: string; branch?: string; conversaId: string; parentId: string }
  /** Etapa do fluxo (só tarefas). */
  etapa?: { id: string; nome: string }
  /** Worker ligado ao card (clicar abre). */
  ligado?: { status: Status; agente?: string; conversaId: string }
  /** Arquivo .md ligado (botão "Abrir arquivo"). */
  arquivo?: string
  base?: string
  conflito?: boolean
  /** De que trabalho o card é (título da spec que gerou a task). */
  assunto?: string
}

export type PainelColuna = 'afazer' | 'fazendo' | 'validacao' | 'pronto'

/** Painel do projeto em quadro (SPEC seção 14). O Paulo mexe nas tarefas pela tela; workers são automáticos. */
export interface Painel {
  projectId: string
  atualizadoAs: string
  resumo: { label: string; n: number; tone: ChipTone }[]
  colunas: { id: PainelColuna; nome: string; cards: PainelCard[] }[]
  testes: { caso: string; status: TestStatus; obs: string }[]
  notas: string
  /** Etapas do projeto (para o menu do card). */
  etapas?: { id: string; nome: string }[]
}

// ---------- Painel do Jira (SPEC seção 15, perfil Trabalho) ----------

export type JiraCategoria = 'afazer' | 'andamento' | 'pronto'

/** Conexão com o Jira pelo MCP oficial da Atlassian (login OAuth no navegador). */
export interface JiraStatus {
  conectado: boolean
  /** O login está aberto no navegador, esperando o Paulo. */
  conectando?: boolean
  /** Endereço do login, se o navegador não abriu sozinho. */
  linkLogin?: string
  site?: string
  siteUrl?: string
  usuario?: string
  email?: string
  /** Filtro salvo do quadro (chaves de projeto, ex.: NE). Vazio = todos. */
  projetos: string[]
  erro?: string
}

export interface JiraCard {
  key: string
  titulo: string
  tipo: string
  prioridade?: string
  epico?: { key: string; titulo: string }
  url: string
  status: string
  categoria: JiraCategoria
  projeto: string
  atualizadoEm?: number
}

export interface JiraColuna {
  /** Nome do status em minúsculas. */
  id: string
  nome: string
  categoria: JiraCategoria
  cards: JiraCard[]
}

export interface JiraBoard {
  atualizadoAs: string
  colunas: JiraColuna[]
  /** Projetos que aparecem nos cards (para os chips de filtro). */
  projetos: string[]
  filtro: string[]
  total: number
}

/** Campo que a transição exige. "no-jira": o app não sabe preencher; o Paulo preenche no Jira. */
export interface JiraField {
  id: string
  nome: string
  tipo: 'texto' | 'texto-longo' | 'numero' | 'data' | 'opcao' | 'opcoes' | 'etiquetas' | 'no-jira'
  obrigatorio: boolean
  opcoes?: { id: string; nome: string }[]
  comHora?: boolean
}

export interface JiraTransition {
  id: string
  nome: string
  /** Status de destino. */
  para: string
  paraCategoria: JiraCategoria
  campos: JiraField[]
}

export type JiraTransitionResult =
  | { ok: true }
  /** O Jira recusou: mensagem e, se ele apontou, os campos que faltam. */
  | { ok: false; erro: string; campos: JiraField[] }

/** Ordem manual da lateral. Nada se reordena sozinho (SPEC seção 3). */
export interface SidebarOrder {
  /** profileId -> ids de projetos (sem o fixo "Conversas"). */
  projects: Record<string, string[]>
  /** projectId -> ids de conversas. */
  conversations: Record<string, string[]>
}

export type PermissionDecision = 'permitir' | 'permitir-sempre' | 'negar'

export type EngineEvent =
  | { type: 'conversation.status'; conversationId: string; status: Status; pendentes?: number }
  | { type: 'painel.updated'; projectId: string }
  /** Perfis, projetos ou conversas mudaram (criou, renomeou, mudou pasta). */
  | { type: 'profiles.changed' }
  | { type: 'message.added'; conversationId: string; message: Message }
  /** Substitui a mensagem de mesmo id. */
  | { type: 'message.updated'; conversationId: string; message: Message }
  /** Texto novo no fim de uma mensagem em streaming. */
  | { type: 'message.delta'; conversationId: string; messageId: string; text: string }
  | { type: 'connection'; state: 'conectado' | 'desconectado' }
  /** A conexão com o Jira mudou (conectou, desconectou, erro). */
  | { type: 'jira.changed' }
  /** Skills, agentes, MCPs, plugins ou instruções de um perfil mudaram. */
  | { type: 'claude.changed'; profileId: ProfileId }

export interface ProjectSettings {
  name?: string
  pastas?: string[]
  permissionMode?: PermissionMode
  alwaysAllow?: AllowRule[]
  /** null tira o limite. */
  limite?: UsageLimit | null
  /** null volta para o padrão (Spec, Tasks, Execução, QA). */
  etapas?: EtapaFluxo[] | null
  /** "" volta para o padrão (main). */
  baseBranch?: string
}

/** Rodar só até a conta chegar a X% (por janela). */
export interface UsageLimit {
  cincoHoras?: number
  semana?: number
}

/** Uso da conta do perfil (o mesmo do /usage do Claude Code). */
export interface AccountUsage {
  /** false: conta sem limite de plano, ou não deu para ler. */
  disponivel: boolean
  cincoHoras?: { pct: number; renovaEm?: number }
  semana?: { pct: number; renovaEm?: number }
  lidoEm: number
  erro?: string
}

/** Arquivo de texto aberto no editor do painel da direita (SPEC 17b, item 2b). */
export interface ArquivoTexto {
  /** Caminho completo. */
  caminho: string
  texto: string
  /** Hora da última mudança no disco (ms): salvar confere se ninguém mexeu depois. */
  mtime: number
}

/** Gasto de tokens (SPEC seção 17b): o que cada tipo de chamada ao Claude consumiu. */
export type GastoTipo = 'conversa' | 'worker' | 'agente' | 'memoria' | 'triagem' | 'outro'

export interface UsoModelo {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  /** Custo estimado em dólares (preço de lista; no plano por assinatura é só referência). */
  custo: number
}

export interface LinhaGasto {
  chave: string
  rotulo: string
  uso: UsoModelo
  /** Quantas respostas. */
  vezes: number
  tipo?: GastoTipo
  conversationId?: string
}

export interface ResumoGasto {
  desde: number
  total: UsoModelo
  vezes: number
  porTipo: LinhaGasto[]
  porItem: LinhaGasto[]
  porModelo: LinhaGasto[]
}

/** "Permitir sempre": ferramenta e, para Bash, o comando ou prefixo ("npm install:*"). */
export interface AllowRule {
  tool: string
  content?: string
}

export interface ProfileSettings {
  roots?: string[]
  instructions?: string
  accountMode?: AccountMode
  /** Só para o modo "pasta". */
  configDir?: string
  /** null tira o horário de silêncio. */
  silencio?: Silencio | null
  /** "dono/nome" do repositório de skills do time; "" ou null tira o destino Time. */
  repoTime?: string | null
}

/** Resposta do "+" do perfil: a conversa criada e onde ela ficou. */
export interface StartResult {
  conversation: Conversation
  projectId: string
  projectName: string
  placement: Placement
}

// ---------- Configurações do Claude (SPEC seção 17, etapa 11) ----------

/** De onde vem cada item: a pasta de configuração do perfil, o .claude/ de uma pasta de projeto, um plugin ou o próprio app. */
export type ClaudeOrigem = 'perfil' | 'projeto' | 'plugin' | 'app'
export type ClaudeKind = 'skill' | 'comando' | 'agente' | 'mcp'

export interface ClaudeItem {
  /** Identificador estável (tipo, origem e caminho). */
  id: string
  kind: ClaudeKind
  name: string
  description: string
  origem: ClaudeOrigem
  /** "Perfil", "Projeto · loja", "Plugin · time-jira", "Paulooza". */
  origemLabel: string
  /** Arquivo ou pasta do item (para mostrar). */
  caminho?: string
  /** Itens de plugin: o id do plugin (nome@marketplace). */
  plugin?: string
  /** MCP: "http · https://…" ou "stdio · npx …". */
  detalhe?: string
  /** Agente: ferramentas e modelo, quando o arquivo diz. */
  ferramentas?: string[]
  modelo?: string
}

export interface ClaudePlugin {
  /** nome@marketplace (ex.: time-jira@synced). */
  id: string
  name: string
  description: string
  version?: string
  enabled: boolean
  /** sincronizado: vem pela conta do Claude (claude.ai); marketplace: instalado de um marketplace; importado: cópia trazida do Mac. */
  tipo: 'sincronizado' | 'marketplace' | 'importado'
  /** Quantos itens o plugin traz. */
  itens: { skills: number; comandos: number; agentes: number; mcps: number }
}

export interface ClaudeConfig {
  profileId: ProfileId
  /** CLAUDE_CONFIG_DIR do perfil (ou ~/.claude, na conta padrão do Mac). */
  pasta: string
  /** Motivo de a tela ser só leitura (conta padrão do Mac: o app não mexe no ~/.claude). */
  somenteLeitura?: string
  skills: ClaudeItem[]
  agentes: ClaudeItem[]
  mcps: ClaudeItem[]
  plugins: ClaudePlugin[]
  /** CLAUDE.md da conta do perfil. */
  instrucoes: { texto: string; caminho: string }
  /** Pastas de projeto do perfil que podem receber itens (destino "Projeto"). */
  pastasProjeto: string[]
  /** Itens na lixeira do app. */
  lixeira: number
  /** Destino "Time" (perfil com repositório do time configurado): o repositório do time e se há um envio preparado esperando confirmação. */
  time?: { repositorio: string; pendente?: TimeDraft }
  /** Plugins não puderam ser lidos (Claude Code indisponível). */
  aviso?: string
}

export type ClaudeDestino = { tipo: 'perfil' } | { tipo: 'projeto'; pasta: string } | { tipo: 'time' }

/** Um item do Claude Code deste Mac (~/.claude) que pode vir para o perfil. */
export interface MacItem {
  id: string
  kind: ClaudeKind | 'plugin' | 'instrucoes'
  name: string
  description: string
  /** novo: o perfil não tem; igual: já tem igual; diferente: tem com outro conteúdo (importar substitui, e o antigo vai para a lixeira); conta: o plugin já vem pela conta do perfil. */
  estado: 'novo' | 'igual' | 'diferente' | 'conta'
  /** O que fica de fora ou precisa de atenção (ex.: segredo removido, login de novo). */
  aviso?: string
  /** Pasta do projeto, para MCPs que no Mac valem só numa pasta. */
  pasta?: string
}

export interface ImportResult {
  importados: string[]
  avisos: string[]
  erros: string[]
}

export interface NewClaudeItem {
  kind: 'skill' | 'agente' | 'comando' | 'mcp'
  nome: string
  descricao: string
  /** Skill, comando e agente: as instruções (corpo do arquivo). */
  corpo?: string
  /** Agente: ferramentas (vazio = todas) e modelo. */
  ferramentas?: string[]
  modelo?: string
  /** MCP: http (url) ou stdio (comando e argumentos). */
  mcp?: { tipo: 'http' | 'stdio'; url?: string; comando?: string; args?: string[] }
  destino: ClaudeDestino
}

/** Envio para o repositório do time preparado numa cópia local, esperando a confirmação do Paulo. */
export interface TimeDraft {
  branch: string
  mensagem: string
  arquivos: string[]
  diff: string
}

export interface TrashEntry {
  id: string
  kind: ClaudeKind | 'instrucoes'
  name: string
  origemLabel: string
  /** De onde saiu (volta para lá ao restaurar). */
  caminho: string
  excluidoEm: number
  /** Depois disso some de vez. */
  expiraEm: number
}

/** Resultado de olhar um repositório git ou marketplace antes de instalar. */
export interface RepoScan {
  token: string
  fonte: string
  /** marketplace: tem plugins para instalar; itens: skills/agentes/comandos soltos. */
  tipo: 'marketplace' | 'itens'
  plugins: { name: string; description: string }[]
  itens: { id: string; kind: ClaudeKind; name: string; description: string }[]
}

export interface PauloozaClient {
  listProfiles(): Promise<Profile[]>
  getMessages(conversationId: string): Promise<Message[]>
  getPainel(projectId: string): Promise<Painel>
  /** Tarefas do Painel pela tela (sem o Claude). `posicao`: entre as tarefas da coluna, 0 = topo. */
  criarTarefaPainel(projectId: string, tarefa: { titulo: string; resumo?: string; coluna?: PainelColuna; posicao?: number }): Promise<Painel>
  editarTarefaPainel(
    projectId: string,
    tarefaId: string,
    mudanca: { titulo?: string; resumo?: string; coluna?: PainelColuna; posicao?: number; etapa?: string; base?: string; arquivo?: string }
  ): Promise<Painel>
  excluirTarefaPainel(projectId: string, tarefaId: string): Promise<Painel>
  getSidebarOrder(): Promise<SidebarOrder>
  saveSidebarOrder(order: SidebarOrder): Promise<void>
  /** Eventos ao vivo do motor (WebSocket no motor real). Devolve a função para cancelar. */
  subscribe(onEvent: (event: EngineEvent) => void): () => void

  updateProfile(profileId: ProfileId, settings: ProfileSettings): Promise<Profile>
  /** Verifica de novo a conta do perfil. */
  refreshAccount(profileId: ProfileId): Promise<Account>
  /** Roda o login do Claude Code no CLAUDE_CONFIG_DIR do perfil (abre o navegador). */
  loginAccount(profileId: ProfileId): Promise<Account>
  cancelLogin(profileId: ProfileId): Promise<void>
  /** "+" do perfil: o motor decide o projeto pela primeira mensagem e já a envia. */
  startConversation(profileId: ProfileId, text: string, attachmentIds: string[]): Promise<StartResult>
  /** Arrastar ou "mudar": leva a conversa para outro projeto do mesmo perfil. */
  moveConversation(conversationId: string, projectId: string, index?: number): Promise<void>

  createProject(profileId: ProfileId, name: string): Promise<Project>
  updateProject(projectId: string, settings: ProjectSettings): Promise<Project>
  createConversation(projectId: string): Promise<Conversation>
  renameConversation(conversationId: string, title: string): Promise<void>
  /** Sobe um anexo (imagem ou PDF) e devolve a referência para mandar na mensagem. */
  uploadAttachment(file: File): Promise<Attachment>
  /** Endereço para mostrar a miniatura de um anexo. */
  attachmentUrl(attachment: Attachment): string
  /** Modelos que a conta do perfil pode usar. */
  listModels(profileId: string): Promise<ModelOption[]>
  /** Troca o modelo da conversa ou worker ("" = padrão da conta); vale na hora, mesmo no meio de uma resposta. */
  setModel(conversationId: string, modelo: string): Promise<void>
  /** Agentes automáticos (SPEC seção 16). */
  createAgente(profileId: string, input: AgenteInput): Promise<Conversation>
  updateAgente(conversationId: string, input: Partial<AgenteInput> & { ativo?: boolean }): Promise<void>
  runAgente(conversationId: string): Promise<void>
  /** Endereço (WebSocket) do terminal da conversa ou worker; null quando não há motor (dados de exemplo). */
  terminalUrl(conversationId: string, cols: number, rows: number): Promise<string | null>
  sendMessage(conversationId: string, text: string, attachmentIds: string[]): Promise<void>
  interrupt(conversationId: string): Promise<void>
  answerPermission(conversationId: string, requestId: string, decision: PermissionDecision): Promise<void>
  /** O Paulo abriu a conversa: o que esperava por ele foi visto. */
  markSeen(conversationId: string): Promise<void>
  /** "Pronto, acabamos": memória, apaga a cópia isolada e arquiva (SPEC seção 6). */
  closeConversation(conversationId: string, choice?: CloseChoice): Promise<CloseResult>
  /** Arquivada reaberta como conversa nova no mesmo projeto. */
  reopenConversation(conversationId: string): Promise<{ conversation: Conversation; projectId: string }>
  /** Memória do projeto (memoria.md na pasta do app). */
  getMemory(projectId: string): Promise<{ texto: string; caminho: string }>
  /** Uso da conta do perfil (janela de 5h e semana). novo: lê de novo agora. */
  getUsage(profileId: ProfileId, novo?: boolean): Promise<AccountUsage>
  /** Os .md da pasta da conversa (relativos), para abrir no editor. */
  listMarkdown(conversationId: string): Promise<{ pasta: string | null; arquivos: string[] }>
  /** Lê um arquivo de texto (relativo à pasta da conversa, ou completo). */
  readFile(conversationId: string, caminho: string): Promise<ArquivoTexto>
  /** Salva se ninguém mexeu desde `mtime`; senão o erro tem status 409. forcar: salva mesmo assim. */
  saveFile(conversationId: string, caminho: string, texto: string, mtime: number | undefined, forcar?: boolean): Promise<{ mtime: number }>
  /** Gasto de tokens do perfil nos últimos `dias` (contando hoje). */
  getGasto(profileId: ProfileId, dias: number): Promise<ResumoGasto>
  /** Pausada pelo limite: continua mesmo assim até a janela renovar. */
  continueAnyway(conversationId: string): Promise<void>
  cancelReminder(reminderId: string): Promise<void>

  // Painel do Jira (perfil Trabalho)
  getJira(): Promise<JiraStatus>
  /** Abre o login OAuth da Atlassian no navegador. */
  connectJira(): Promise<JiraStatus>
  cancelJira(): Promise<void>
  disconnectJira(): Promise<JiraStatus>
  /** Filtro do quadro por projeto (vazio = todos). */
  setJiraFilter(projetos: string[]): Promise<JiraStatus>
  /** Os cards do Paulo. novo: busca de novo agora. */
  getJiraBoard(novo?: boolean): Promise<JiraBoard>
  getJiraTransitions(key: string): Promise<JiraTransition[]>
  transitionJira(key: string, transitionId: string, valores: Record<string, string | string[]>): Promise<JiraTransitionResult>
  /** Conversa no Trabalho já com o contexto do card. */
  openJiraConversation(key: string): Promise<StartResult>

  // Configurações do Claude (SPEC seção 17)
  getClaudeConfig(profileId: ProfileId): Promise<ClaudeConfig>
  getClaudeItem(profileId: ProfileId, itemId: string): Promise<{ texto: string; caminho: string }>
  saveClaudeInstructions(profileId: ProfileId, texto: string): Promise<void>
  listMacItems(profileId: ProfileId): Promise<MacItem[]>
  importFromMac(profileId: ProfileId, ids: string[] | 'tudo'): Promise<ImportResult>
  addClaudeItem(profileId: ProfileId, item: NewClaudeItem): Promise<{ time?: TimeDraft }>
  /** "Criar com o Claude": abre uma conversa que escreve o item no lugar certo. */
  createWithClaude(profileId: ProfileId, body: { kind: 'skill' | 'agente' | 'comando'; pedido: string; destino: ClaudeDestino }): Promise<StartResult>
  deleteClaudeItem(profileId: ProfileId, itemId: string): Promise<void>
  pluginAction(profileId: ProfileId, pluginId: string, acao: 'ativar' | 'desativar' | 'desinstalar'): Promise<void>
  scanRepo(profileId: ProfileId, fonte: string): Promise<RepoScan>
  installFromRepo(profileId: ProfileId, body: { token: string; plugins?: string[]; itens?: string[]; destino: ClaudeDestino }): Promise<ImportResult & { time?: TimeDraft }>
  getTimeDraft(profileId: ProfileId): Promise<TimeDraft | null>
  /** Push só depois da confirmação na tela. */
  sendTimeDraft(profileId: ProfileId, branch: string): Promise<{ url: string }>
  discardTimeDraft(profileId: ProfileId): Promise<void>
  listTrash(profileId: ProfileId): Promise<TrashEntry[]>
  restoreTrash(profileId: ProfileId, id: string): Promise<void>
}
