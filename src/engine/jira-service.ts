// Painel do Jira (SPEC seção 15): o que a tela pede, feito pelas ferramentas do MCP da Atlassian.
// Só lê, exceto `transition`, que move o card (sempre depois da confirmação do Paulo na tela).
import type { JiraBoard, JiraField, JiraTransition, JiraTransitionResult } from '../renderer/src/api/types.ts'
import {
  BOARD_FIELDS,
  CAMPOS_CONHECIDOS,
  ISSUE_CONTEXT_FIELDS,
  VALIDADORES_NE,
  boardJql,
  buildBoard,
  fieldValues,
  issueContext,
  parseJiraError,
  toField,
  toTransitions,
  type IssueContext,
  type RawFieldMeta,
  type RawIssue,
  type RawTransition
} from './jira-board.ts'
import type { JiraTools, ToolInfo } from './jira-mcp.ts'

export interface JiraSite {
  cloudId: string
  site: string
  siteUrl: string
  usuario?: string
  email?: string
  accountId?: string
}

/** Lê JSON do texto de uma ferramenta (às vezes vem com texto em volta). */
export function parseToolJson<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T
  } catch {
    const m = text.match(/[[{][\s\S]*[\]}]/)
    if (!m) return undefined
    try {
      return JSON.parse(m[0]) as T
    } catch {
      return undefined
    }
  }
}

const KEY_RE = /^[A-Z][A-Z0-9_]{0,19}-\d{1,9}$/

export function checkKey(key: string): string {
  const k = key.trim().toUpperCase()
  if (!KEY_RE.test(k)) throw new Error(`Chave de card inválida: ${key}`)
  return k
}

export class JiraService {
  private tools: JiraTools
  private info: ToolInfo[] | undefined

  constructor(tools: JiraTools) {
    this.tools = tools
  }

  /** Só manda os argumentos que a ferramenta aceita (o MCP da Atlassian muda com o tempo). */
  private async args(tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    this.info ??= await this.tools.listTools()
    const t = this.info.find((x) => x.name === tool)
    if (!t) throw new Error(`O MCP da Atlassian não tem a ferramenta ${tool}.`)
    const props = t.inputSchema?.properties
    if (!props) return args
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(args)) {
      if (!(k in props) || v === undefined) continue
      const type = (props[k] as { type?: string | string[] })?.type
      out[k] = Array.isArray(v) && (type === 'string' || (Array.isArray(type) && !type.includes('array'))) ? v.join(',') : v
    }
    return out
  }

  private async call<T>(tool: string, args: Record<string, unknown>): Promise<T> {
    const r = await this.tools.callTool(tool, await this.args(tool, args))
    if (r.isError) throw new Error(parseJiraError(r.text).mensagem)
    const data = (r.raw as T | undefined) ?? parseToolJson<T>(r.text)
    if (data === undefined) throw new Error(`Resposta inesperada do Jira (${tool}).`)
    return data
  }

  /** Site e usuário conectados (o primeiro site com Jira). */
  async site(): Promise<JiraSite> {
    const raw = await this.call<unknown>('getAccessibleAtlassianResources', {})
    const list = (Array.isArray(raw) ? raw : ((raw as { resources?: unknown[] })?.resources ?? [])) as {
      id: string
      url: string
      name?: string
      scopes?: string[]
    }[]
    const jira = list.find((r) => !r.scopes || r.scopes.some((s) => /jira/.test(s))) ?? list[0]
    if (!jira) throw new Error('A conta conectada não tem acesso a nenhum site do Jira.')
    let user: { account_id?: string; accountId?: string; name?: string; displayName?: string; email?: string; emailAddress?: string } = {}
    try {
      user = await this.call('atlassianUserInfo', {})
    } catch {
      /* o nome é só para mostrar */
    }
    return {
      cloudId: jira.id,
      site: new URL(jira.url).host,
      siteUrl: jira.url,
      usuario: user.name ?? user.displayName,
      email: user.email ?? user.emailAddress,
      accountId: user.account_id ?? user.accountId
    }
  }

  /** Os cards do Paulo, no quadro. `projetos` filtra (vazio = todos). */
  async board(site: JiraSite, projetos: string[]): Promise<JiraBoard> {
    const issues: RawIssue[] = []
    let next: string | undefined
    for (let page = 0; page < 4; page++) {
      const r = await this.call<{ issues?: RawIssue[]; nextPageToken?: string; isLast?: boolean }>('searchJiraIssuesUsingJql', {
        cloudId: site.cloudId,
        jql: boardJql(),
        fields: BOARD_FIELDS,
        maxResults: 100,
        nextPageToken: next
      })
      issues.push(...(r.issues ?? []))
      next = r.nextPageToken
      if (!next || r.isLast) break
    }
    return buildBoard(issues, site.siteUrl, projetos)
  }

  private async issue(site: JiraSite, key: string, fields: string[], expand?: string): Promise<RawIssue & { names?: Record<string, string>; editmeta?: { fields?: Record<string, RawFieldMeta> } }> {
    return this.call('getJiraIssue', { cloudId: site.cloudId, issueIdOrKey: key, fields, expand })
  }

  /** Transições disponíveis agora, com os campos obrigatórios que faltam. */
  async transitions(site: JiraSite, key: string): Promise<JiraTransition[]> {
    const k = checkKey(key)
    const r = await this.call<{ transitions?: RawTransition[] } | RawTransition[]>('getTransitionsForJiraIssue', {
      cloudId: site.cloudId,
      issueIdOrKey: k,
      expand: 'transitions.fields'
    })
    const raw = Array.isArray(r) ? r : (r.transitions ?? [])
    const projeto = k.split('-')[0]
    let issue: { projeto: string; fields?: Record<string, unknown>; editmeta?: Record<string, RawFieldMeta> } = { projeto }
    const validados = [...new Set(raw.flatMap((t) => VALIDADORES_NE[t.id] ?? []))]
    if (projeto === 'NE' && validados.length) {
      // O validador do fluxo do NE exige campos fora da tela: só pede os que o card ainda não tem.
      const i = await this.issue(site, k, validados, 'editmeta')
      issue = { projeto, fields: i.fields, editmeta: i.editmeta?.fields }
    }
    return toTransitions(raw, issue)
  }

  /** Move o card (depois da confirmação na tela). Recusa do Jira volta como formulário. */
  async transition(site: JiraSite, key: string, transitionId: string, valores: Record<string, string | string[]>): Promise<JiraTransitionResult> {
    const k = checkKey(key)
    const all = await this.transitions(site, k)
    const t = all.find((x) => x.id === transitionId)
    if (!t) return { ok: false, erro: 'Esta mudança não está mais disponível para o card. Atualize o quadro.', campos: [] }
    // Campos que o Jira apontou numa recusa anterior também vão (o formulário já os mostrou).
    const extras = Object.keys(valores)
      .filter((id) => !t.campos.some((c) => c.id === id) && /^(customfield_\d+|labels|duedate|fixVersions|components)$/.test(id))
      .map((id) => toField(id, CAMPOS_CONHECIDOS[id] ?? { name: id, schema: { type: 'string' } }, false))
      .filter((f): f is JiraField => !!f)
    const fields = fieldValues([...t.campos, ...extras], valores)
    const args: Record<string, unknown> = { cloudId: site.cloudId, issueIdOrKey: k, transition: { id: t.id } }
    if (Object.keys(fields).length) args.fields = fields
    const r = await this.tools.callTool('transitionJiraIssue', await this.args('transitionJiraIssue', args))
    if (!r.isError) return { ok: true }
    const { mensagem, campos } = parseJiraError(r.text)
    const extra: JiraField[] = campos
      .filter((id) => !t.campos.some((c) => c.id === id))
      .map((id) => toField(id, CAMPOS_CONHECIDOS[id] ?? { name: id, schema: { type: 'string' } }, true))
      .filter((f): f is JiraField => !!f)
    return { ok: false, erro: mensagem, campos: [...t.campos, ...extra] }
  }

  /** Contexto do card para abrir uma conversa sobre ele. */
  async context(site: JiraSite, key: string): Promise<IssueContext> {
    const k = checkKey(key)
    const issue = await this.issue(site, k, ISSUE_CONTEXT_FIELDS, 'names')
    return issueContext({ ...issue, key: issue.key ?? k }, site.siteUrl)
  }
}
