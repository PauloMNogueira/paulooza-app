// Armazenamento simples em JSON na pasta de dados do app.
//   <dados>/estado.json            perfis, projetos, conversas, ordem da lateral
//   <dados>/mensagens/<id>.json    mensagens de cada conversa
//   <dados>/anexos/<id>.<ext>      imagens e PDFs enviados
//   <dados>/conversas/<id>/        pasta temporária das conversas sem pasta
//   <dados>/perfis/<id>/claude/    CLAUDE_CONFIG_DIR da conta própria de cada perfil
//   <dados>/copias/<conversa>/<pasta>  cópias isoladas (git worktree) das pastas ocupadas
//   <dados>/memoria/<projeto>.md   memória do projeto (escrita no "Pronto, acabamos")
// Gravação atômica (arquivo temporário + rename) e com atraso curto para não gravar a cada letra.
import type { Agenda, Silencio } from './agentes'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Copy } from './folders'
import type { UsageLimit } from './usage'
import type { Reminder } from './reminders'
import type { PainelData } from './painel'
import { randomUUID } from 'node:crypto'
import { upgradeRules, type AllowRule } from './allow-rules.ts'
import type {
  AccountMode,
  Message,
  PermissionMode,
  Placement,
  ProfileId,
  SidebarOrder,
  Status
} from '../renderer/src/api/types'

/** Agenda e estado de um agente automático (SPEC seção 16). */
export interface Automatico {
  instrucoes: string
  agenda: Agenda
  /** Pausado pelo Paulo: não roda sozinho. */
  ativo: boolean
  /** Próxima execução (ms). */
  proximo: number
  ultimo?: number
  execucoes: number
  /** O que o agente guardou para a próxima execução. */
  memoria?: string
  /** Execução em andamento: o aviso que a abriu e se o agente chamou avisar_paulo. */
  atual?: { avisoId: string; novidade?: string }
  /** Checagem sem modelo (SPEC 17b, etapa 3): o Claude só roda se o Jira mudou. */
  checagem?: import('./checagem').Checagem
  /** Última fotografia dos cards vigiados. */
  foto?: import('./checagem').Foto
  /** Checagens que acabaram sem chamar o Claude. */
  checagens?: number
}

export interface StoredProfile {
  id: ProfileId
  name: string
  initial: string
  roots: string[]
  instructions: string
  accountMode: AccountMode
  /** Só no modo "pasta": o CLAUDE_CONFIG_DIR escolhido. */
  customConfigDir?: string
  /** Formato antigo (etapas 1 e 2). */
  root?: string
  /** Horário de silêncio dos agentes automáticos: rodam, mas não notificam. */
  silencio?: Silencio
  /** Repositório de skills do time no GitHub ("dono/nome"): liga o destino Time na tela Claude. */
  repoTime?: string
}

/** Regra "Permitir sempre" guardada pelo app (não escreve nada dentro do repositório). */
export type { AllowRule }

export interface StoredProject {
  id: string
  profileId: ProfileId
  name: string
  fixed?: boolean
  /** Projeto fixo "Agentes" do perfil (agentes automáticos, SPEC seção 16). Também é `fixed`. */
  agentes?: boolean
  pastas: string[]
  /** Formato antigo (etapa 2): uma pasta só. */
  pasta?: string
  /** Criado pelo "+" do perfil para esta conversa; some se ela for levada embora e ele ficar vazio. */
  createdFor?: string
  permissionMode: PermissionMode
  alwaysAllow: AllowRule[]
  /** Limite de uso (SPEC seção 8). Vazio = sem limite. */
  limite?: UsageLimit
  /** Etapas do fluxo pelo Painel (SPEC 17b, 2a). Vazio = o padrão (Spec, Tasks, Execução, QA). */
  etapas?: import('./painel-fluxo').Etapa[]
  /** Branch base onde o trabalho dos cards é juntado (o card pode trocar). Vazio = main. */
  baseBranch?: string
  createdAt: number
}

export interface StoredConversation {
  id: string
  profileId: ProfileId
  projectId: string
  title: string
  /** O título ainda é o provisório ("Nova conversa") e vira a primeira mensagem. */
  autoTitle?: boolean
  status: Status
  pendentes?: number
  /** Pasta onde a conversa roda. Fixa depois da primeira mensagem (a retomada depende dela). */
  cwd?: string
  sessionId?: string
  /** Outras pastas da frente que a conversa também enxerga. */
  extraDirs?: string[]
  /** CLAUDE_CONFIG_DIR desta conversa, fixado na criação (a conta não muda depois). Vazio = conta padrão do Mac. */
  configDir?: string
  placement?: Placement
  /** Cópias isoladas desta conversa (pastas que estavam ocupadas por outra conversa). */
  copias?: Copy[]
  archived?: boolean
  /** Encerrada pelo "Pronto, acabamos". */
  closedAt?: number
  /** Pausada pelo limite de uso do projeto: até quando e por quê. */
  pausa?: { ate: number; motivo: string }
  /** Mensagens do Paulo guardadas durante a pausa (vão quando ela acabar). */
  filaPausa?: { text: string; attachmentIds: string[] }[]
  /** A pausa interrompeu o Claude no meio: ao voltar, pede para continuar de onde parou. */
  retomar?: boolean
  /** "Continuar mesmo assim": ignora o limite até esta hora (a renovação da janela). */
  ignorarLimiteAte?: number
  /** Worker (SPEC seção 14): a conversa que o abriu. */
  parentId?: string
  /** Agente nomeado com que o worker roda (ex.: bill). */
  agent?: string
  /** Modelo do Claude escolhido (vazio = padrão da conta). */
  model?: string
  /** Última leitura acumulada de tokens da sessão (o gasto registra só a diferença). */
  gastoVisto?: { sessionId: string; modelos: import('./gasto').UsoPorModelo }
  /** Agente automático (projeto "Agentes"): agenda, instruções e memória entre execuções. */
  automatico?: Automatico
  /** A última novidade do agente chegou no horário de silêncio: não notifica. */
  silenciada?: boolean
  /** Último resultado do worker (vai para a conversa principal e para o Painel). */
  resultado?: string
  /** O que o Paulo disse aos workers desde a última mensagem: vai junto com a próxima. */
  contextoPendente?: string[]
  /** Worker de um card do Painel (SPEC 17b, 2a): pertence ao projeto, não a uma conversa. */
  card?: { tarefaId: string; etapa: string; resumiu?: boolean }
  /** Conversa principal: até quando já viu o Painel (as novidades depois disso vão na próxima mensagem). */
  painelVisto?: number
  createdAt: number
}

export interface State {
  version: 1
  profiles: StoredProfile[]
  projects: StoredProject[]
  conversations: StoredConversation[]
  order: SidebarOrder
  /** Já migrou para o padrão "Perguntar só o arriscado". */
  permissoesV2?: boolean
  /** "Permitir sempre" de comandos já guardado como prefixo (07/12/2026). */
  regrasV3?: boolean
  /** Pasta original (caminho completo) -> conversa dona dela (SPEC seção 5). */
  owners?: Record<string, string>
  /** Lembretes ativos (SPEC seção 10). */
  lembretes?: Reminder[]
  /** Painel de cada projeto (SPEC seção 14): tarefas, testes e notas que o Claude preenche. */
  paineis?: Record<string, PainelData>
  /** Jira conectado no perfil Trabalho (SPEC seção 15). Só o que não é segredo: os tokens ficam no Keychain. */
  jira?: StoredJira
}

export interface StoredJira {
  cloudId: string
  site: string
  siteUrl: string
  usuario?: string
  email?: string
  accountId?: string
  /** Filtro do quadro (chaves de projeto). Vazio = todos. */
  projetos?: string[]
  /** Validadores aprendidos pela recusa do Jira: id da transição -> ids dos campos que ela exige (SPEC seção 15). */
  validadores?: Record<string, string[]>
}

const DEFAULT_PROFILES: StoredProfile[] = [
  { id: 'trabalho', name: 'Trabalho', initial: 'T', roots: ['~/trabalho'], instructions: '', accountMode: 'app' },
  { id: 'pessoal', name: 'Pessoal', initial: 'P', roots: ['~/projetos'], instructions: '', accountMode: 'app' }
]

export const newId = (): string => randomUUID().slice(0, 8)

export class Store {
  readonly dir: string
  state: State
  private messages = new Map<string, Message[]>()
  private timers = new Map<string, NodeJS.Timeout>()

  constructor(dir: string) {
    this.dir = dir
    for (const sub of ['', 'mensagens', 'anexos', 'conversas', 'copias', 'memoria']) mkdirSync(join(dir, sub), { recursive: true })
    this.state = this.load()
  }

  private load(): State {
    const file = join(this.dir, 'estado.json')
    let state: State
    if (existsSync(file)) {
      state = JSON.parse(readFileSync(file, 'utf8')) as State
    } else {
      state = { version: 1, profiles: DEFAULT_PROFILES, projects: [], conversations: [], order: { projects: {}, conversations: {} }, permissoesV2: true, regrasV3: true }
    }
    // Formato antigo: uma pasta-raiz por perfil e uma pasta por projeto.
    for (const p of state.profiles) {
      if (!p.roots) p.roots = p.root ? [p.root] : []
      delete p.root
      p.instructions ??= ''
      p.accountMode ??= 'app'
      delete (p as { configDir?: string }).configDir
    }
    for (const pr of state.projects) {
      if (!pr.pastas) pr.pastas = pr.pasta ? [pr.pasta] : []
      delete pr.pasta
    }
    // Permissões v2 (decisão do Paulo em 05/12/2026): o padrão passa a ser "Perguntar só o
    // arriscado". Projetos que estavam no padrão antigo ("aceitar edições") mudam uma vez.
    if (!state.permissoesV2) {
      for (const pr of state.projects) if (pr.permissionMode === 'aceitar-edicoes') pr.permissionMode = 'so-arriscado'
      state.permissoesV2 = true
    }
    // "Permitir sempre" antigo guardava o comando inteiro e nunca valia de novo: vira prefixo.
    if (!state.regrasV3) {
      for (const pr of state.projects) pr.alwaysAllow = upgradeRules(pr.alwaysAllow ?? [])
      state.regrasV3 = true
    }
    // Todo perfil tem os projetos fixos "Agentes" e "Conversas".
    for (const p of state.profiles) {
      if (!state.projects.some((pr) => pr.profileId === p.id && pr.agentes)) {
        state.projects.push({
          id: `${p.id}-agentes`,
          profileId: p.id,
          name: 'Agentes',
          fixed: true,
          agentes: true,
          pastas: [],
          permissionMode: 'so-arriscado',
          alwaysAllow: [],
          createdAt: Date.now()
        })
      }
      if (!state.projects.some((pr) => pr.profileId === p.id && pr.fixed && !pr.agentes)) {
        state.projects.push({
          id: `${p.id}-conversas`,
          profileId: p.id,
          name: 'Conversas',
          fixed: true,
          pastas: [],
          permissionMode: 'so-arriscado',
          alwaysAllow: [],
          createdAt: Date.now()
        })
      }
    }
    // Donas das pastas (etapa 5): as conversas que já existiam ficam com as pastas em que rodam,
    // a mais antiga primeiro.
    if (!state.owners) {
      state.owners = {}
      const temp = resolve(this.dir, 'conversas')
      const alive = state.conversations.filter((c) => !c.archived).sort((a, b) => a.createdAt - b.createdAt)
      for (const c of alive)
        for (const p of [c.cwd, ...(c.extraDirs ?? [])]) {
          if (!p || resolve(p).startsWith(temp)) continue
          state.owners[resolve(p)] ??= c.id
        }
    }
    // Nada roda depois de reabrir: quem estava trabalhando ou esperando permissão volta parado.
    for (const c of state.conversations) {
      if (c.status === 'trabalhando' || c.status === 'esperando') {
        c.status = 'parado'
        c.pendentes = undefined
      }
    }
    return state
  }

  save(): void {
    this.schedule('estado', () => this.writeJson(join(this.dir, 'estado.json'), this.state))
  }

  // ---------- jira: validadores aprendidos ----------

  /** Campos que o Jira já recusou por falta numa transição (vazio se nunca aprendeu). */
  validadoresAprendidos(transitionId: string): string[] {
    return [...(this.state.jira?.validadores?.[transitionId] ?? [])]
  }

  /** Junta campos ao que já se sabe da transição, sem repetir. Devolve false se não há Jira conectado. */
  aprenderValidadores(transitionId: string, campos: string[]): boolean {
    const j = this.state.jira
    if (!j) return false
    const atuais = j.validadores?.[transitionId] ?? []
    const novos = [...new Set([...atuais, ...campos])]
    if (novos.length === atuais.length) return true
    j.validadores = { ...(j.validadores ?? {}), [transitionId]: novos }
    this.save()
    return true
  }

  // ---------- mensagens ----------

  getMessages(conversationId: string): Message[] {
    let list = this.messages.get(conversationId)
    if (!list) {
      const file = join(this.dir, 'mensagens', `${conversationId}.json`)
      list = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Message[]) : []
      // Lido do disco = o app foi reaberto e o Claude que pediu já não existe:
      // pedido que ficou aberto vira cancelado (senão fica com botões que não respondem).
      let stale = false
      for (const m of list) {
        if (m.permission?.state === 'pendente') {
          m.permission = { ...m.permission, state: 'cancelado' }
          stale = true
        }
      }
      this.messages.set(conversationId, list)
      if (stale) this.saveMessages(conversationId)
    }
    return list
  }

  saveMessages(conversationId: string): void {
    this.schedule(`m:${conversationId}`, () =>
      this.writeJson(join(this.dir, 'mensagens', `${conversationId}.json`), this.getMessages(conversationId))
    )
  }

  // ---------- helpers ----------

  project(id: string): StoredProject | undefined {
    return this.state.projects.find((p) => p.id === id)
  }

  /** Projeto fixo "Conversas" do perfil. */
  conversasProject(profileId: string): StoredProject {
    return this.state.projects.find((p) => p.profileId === profileId && p.fixed && !p.agentes)!
  }

  /** Projeto fixo "Agentes" do perfil. */
  agentesProject(profileId: string): StoredProject {
    return this.state.projects.find((p) => p.profileId === profileId && p.agentes)!
  }

  conversation(id: string): StoredConversation | undefined {
    return this.state.conversations.find((c) => c.id === id)
  }

  profile(id: string): StoredProfile | undefined {
    return this.state.profiles.find((p) => p.id === id)
  }

  /** CLAUDE_CONFIG_DIR da conta própria do perfil (fica na pasta de dados do app). */
  profileConfigDir(profileId: string): string {
    const d = join(this.dir, 'perfis', profileId, 'claude')
    mkdirSync(d, { recursive: true, mode: 0o700 })
    return d
  }

  /** Pasta temporária do app para conversas sem pasta. */
  tempDir(conversationId: string): string {
    const d = join(this.dir, 'conversas', conversationId)
    mkdirSync(d, { recursive: true })
    return d
  }

  /** Onde ficam as cópias isoladas. */
  copiesDir(): string {
    return join(this.dir, 'copias')
  }

  attachmentsDir(): string {
    return join(this.dir, 'anexos')
  }

  /** Grava tudo o que está pendente (ao sair). */
  flush(): void {
    for (const [key, t] of this.timers) {
      clearTimeout(t)
      this.timers.delete(key)
    }
    this.writeJson(join(this.dir, 'estado.json'), this.state)
    for (const [id, list] of this.messages) this.writeJson(join(this.dir, 'mensagens', `${id}.json`), list)
  }

  private schedule(key: string, fn: () => void): void {
    if (this.timers.has(key)) return
    this.timers.set(
      key,
      setTimeout(() => {
        this.timers.delete(key)
        fn()
      }, 300)
    )
  }

  private writeJson(file: string, data: unknown): void {
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(data, null, 1))
    renameSync(tmp, file)
  }
}
