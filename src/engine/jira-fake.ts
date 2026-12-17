// Jira de mentira, só para testes e capturas (PAULOOZA_JIRA_FAKE=1): imita as ferramentas do MCP
// da Atlassian com cards inventados. Nunca fala com o Jira de verdade.
import type { JiraTools, ToolInfo, ToolResult } from './jira-mcp.ts'
import type { RawIssue, RawTransition } from './jira-board.ts'

const STATUS: Record<string, { id: string; cat: string }> = {
  Backlog: { id: '1', cat: 'new' },
  'Pronto para Refinamento': { id: '2', cat: 'new' },
  'Refinamento Técnico': { id: '3', cat: 'indeterminate' },
  'Plano de Teste': { id: '4', cat: 'indeterminate' },
  'Pronto para Desenvolvimento': { id: '8', cat: 'indeterminate' },
  'Validar SAC': { id: '9', cat: 'indeterminate' },
  'Em Desenvolvimento': { id: '5', cat: 'indeterminate' },
  'Code Review': { id: '6', cat: 'indeterminate' },
  Pronto: { id: '7', cat: 'done' }
}

/** Transições do fluxo, por status atual (ids iguais aos do fluxo do NE onde existem). */
const FLUXO: Record<string, { id: string; name: string; to: string; required?: boolean }[]> = {
  Backlog: [{ id: '251', name: 'Descoberta finalizada', to: 'Pronto para Refinamento' }],
  'Pronto para Refinamento': [
    { id: '71', name: 'Refinar', to: 'Refinamento Técnico' },
    { id: '11', name: 'Voltar ao backlog', to: 'Backlog' }
  ],
  'Refinamento Técnico': [
    { id: '231', name: 'Plano de teste', to: 'Plano de Teste' },
    { id: '21', name: 'Voltar para refinar', to: 'Pronto para Refinamento' }
  ],
  'Plano de Teste': [{ id: '91', name: 'Pronto para desenvolver', to: 'Em Desenvolvimento' }],
  'Em Desenvolvimento': [
    { id: '41', name: 'Enviar para code review', to: 'Code Review' },
    { id: '61', name: 'Concluir', to: 'Pronto', required: true }
  ],
  'Code Review': [
    { id: '51', name: 'Voltar para desenvolvimento', to: 'Em Desenvolvimento' },
    { id: '61', name: 'Concluir', to: 'Pronto', required: true }
  ],
  Pronto: [{ id: '81', name: 'Reabrir', to: 'Em Desenvolvimento' }]
}

const adf = (text: string): unknown => ({
  type: 'doc',
  version: 1,
  content: text.split('\n\n').map((p) => ({ type: 'paragraph', content: [{ type: 'text', text: p }] }))
})

interface Card {
  key: string
  summary: string
  status: string
  type: string
  priority: string
  epic?: { key: string; summary: string }
  description?: string
  criterio?: string
  comments?: { author: string; body: string; created: string }[]
  fields?: Record<string, unknown>
}

export function sampleCards(): Card[] {
  const epic = { key: 'NE-900', summary: 'Pagamento por PIX no estacionamento' }
  const app = { key: 'NE-950', summary: 'Novo login do app' }
  return [
    { key: 'NE-1012', summary: 'Retry do PIX quando o provedor demora a responder', status: 'Em Desenvolvimento', type: 'Tarefa', priority: 'High', epic,
      description: 'Quando o provedor do PIX demora mais de 30 segundos, o pagamento fica preso em processando.\n\nQueremos uma nova tentativa automática com espera crescente.',
      criterio: 'Pagamento preso em processando é tentado de novo até 3 vezes.\n\nDepois da terceira falha, o cliente recebe a mensagem de erro.',
      comments: [
        { author: 'Ana Ribeiro', body: 'O provedor confirmou o limite de 5 chamadas por segundo.', created: '2026-12-03T14:10:00.000-0300' },
        { author: 'Paulo Marcelo', body: 'Vou seguir com espera de 2, 4 e 8 segundos.', created: '2026-12-04T09:22:00.000-0300' }
      ] },
    { key: 'NE-1019', summary: 'Log de conciliação com o id da transação', status: 'Code Review', type: 'Tarefa', priority: 'Medium', epic },
    { key: 'NE-1024', summary: 'Ticket fica em processando depois do estorno', status: 'Refinamento Técnico', type: 'Investigação', priority: 'Highest' },
    { key: 'NE-1031', summary: 'Tela de login com a conta Salesforce', status: 'Pronto para Refinamento', type: 'História', priority: 'Medium', epic: app },
    { key: 'NE-1033', summary: 'Mensagem de erro amigável no cadastro de placa', status: 'Pronto para Refinamento', type: 'Tarefa', priority: 'Low' },
    { key: 'NE-1040', summary: 'Documentar o fluxo de cancela para o time novo', status: 'Backlog', type: 'Tarefa', priority: 'Lowest' },
    { key: 'NE-1002', summary: 'Ajustar timeout da Lambda de cobrança', status: 'Pronto', type: 'Hotfix', priority: 'High', epic },
    { key: 'NE-1045', summary: 'Plano de teste do estorno parcial', status: 'Plano de Teste', type: 'Tarefa', priority: 'Medium', epic },
    { key: 'NE-1047', summary: 'Novo campo de placa no cadastro de empresas', status: 'Pronto para Desenvolvimento', type: 'História', priority: 'Low' },
    { key: 'NE-1050', summary: 'Cliente cobrado duas vezes na saída', status: 'Validar SAC', type: 'Hotfix', priority: 'High' },
    { key: 'MKT-88', summary: 'Banner do Natal no app', status: 'Em Desenvolvimento', type: 'Tarefa', priority: 'Medium' }
  ]
}

const TOOLS: ToolInfo[] = [
  'getAccessibleAtlassianResources',
  'atlassianUserInfo',
  'searchJiraIssuesUsingJql',
  'getJiraIssue',
  'getTransitionsForJiraIssue',
  'transitionJiraIssue'
].map((name) => ({
  name,
  description: `${name} (falso)`,
  inputSchema: {
    type: 'object',
    properties: Object.fromEntries(
      ['cloudId', 'jql', 'fields', 'maxResults', 'nextPageToken', 'issueIdOrKey', 'expand', 'transition'].map((k) => [k, { type: k === 'fields' ? 'array' : k === 'transition' ? 'object' : 'string' }])
    )
  }
}))

/** Jira de mentira com estado (as transições mudam o status do card só na memória). */
export class FakeJiraTools implements JiraTools {
  cards: Card[]
  calls: { name: string; args: Record<string, unknown> }[] = []
  /** Faz a próxima chamada falhar como sem rede (testes de erro de conexão). */
  offline = false

  constructor(cards: Card[] = sampleCards()) {
    this.cards = cards
  }

  async listTools(): Promise<ToolInfo[]> {
    if (this.offline) throw new Error('Sem conexão com o Jira (mcp.atlassian.com). Confira a internet e tente de novo.')
    return TOOLS.map((t) => (t.name === 'transitionJiraIssue' ? { ...t, inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema!.properties, fields: { type: 'object' } } } } : t))
  }

  private raw(c: Card): RawIssue {
    const s = STATUS[c.status]
    return {
      id: c.key.replace(/\D/g, ''),
      key: c.key,
      fields: {
        summary: c.summary,
        status: { id: s.id, name: c.status, statusCategory: { key: s.cat } },
        issuetype: { name: c.type },
        priority: { name: c.priority },
        project: { key: c.key.split('-')[0] },
        parent: c.epic ? { key: c.epic.key, fields: { summary: c.epic.summary, issuetype: { name: 'Epic', hierarchyLevel: 1 } } } : undefined,
        updated: '2026-12-05T10:00:00.000-0300',
        description: c.description ? adf(c.description) : null,
        customfield_10073: c.criterio ? adf(c.criterio) : null,
        comment: { comments: (c.comments ?? []).map((m) => ({ author: { displayName: m.author }, body: adf(m.body), created: m.created })) },
        ...c.fields
      }
    }
  }

  private find(key: unknown): Card {
    const c = this.cards.find((x) => x.key === key)
    if (!c) throw Object.assign(new Error('{"errorMessages":["Issue does not exist or you do not have permission to see it."],"errors":{}}'), { jira: true })
    return c
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    this.calls.push({ name, args })
    if (this.offline) throw new Error('Sem conexão com o Jira (mcp.atlassian.com). Confira a internet e tente de novo.')
    const ok = (v: unknown): ToolResult => ({ text: JSON.stringify(v) })
    try {
      switch (name) {
        case 'getAccessibleAtlassianResources':
          return ok([{ id: 'cloud-falso', url: 'https://exemplo.atlassian.net', name: 'exemplo', scopes: ['read:jira-work', 'write:jira-work'] }])
        case 'atlassianUserInfo':
          return ok({ account_id: 'falso', name: 'Paulo Marcelo', email: 'paulo@exemplo.com' })
        case 'searchJiraIssuesUsingJql':
          return ok({ issues: this.cards.map((c) => this.raw(c)), isLast: true })
        case 'getJiraIssue': {
          const raw = this.raw(this.find(args.issueIdOrKey))
          return ok({
            ...raw,
            names: { customfield_10073: 'Critério de aceitação' },
            editmeta: { fields: { customfield_10117: { name: 'Size', schema: { type: 'option' }, allowedValues: [{ id: '10211', value: 'P' }, { id: '10212', value: 'M' }] } } }
          })
        }
        case 'getTransitionsForJiraIssue': {
          const c = this.find(args.issueIdOrKey)
          const list: RawTransition[] = (FLUXO[c.status] ?? []).map((t) => ({
            id: t.id,
            name: t.name,
            to: { name: t.to, statusCategory: { key: STATUS[t.to].cat } },
            fields: (t.required
              ? {
                  resolution: { required: true, name: 'Resolução', schema: { type: 'resolution', system: 'resolution' }, allowedValues: [{ id: '10000', name: 'Feito' }, { id: '10001', name: 'Não vamos fazer' }] },
                  customfield_10300: { required: true, name: 'Link da PR', schema: { type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:url' } },
                  comment: { required: false, name: 'Comentário', schema: { type: 'comments-page', system: 'comment' } }
                }
              : {}) as RawTransition['fields']
          }))
          return ok({ transitions: list })
        }
        case 'transitionJiraIssue': {
          const c = this.find(args.issueIdOrKey)
          const id = (args.transition as { id?: string })?.id
          const t = (FLUXO[c.status] ?? []).find((x) => x.id === id)
          if (!t) return { text: '{"errorMessages":["Transition id is not valid for this issue."],"errors":{}}', isError: true }
          const fields = (args.fields ?? {}) as Record<string, unknown>
          if (t.required && (!fields.resolution || !fields.customfield_10300))
            return { text: '{"errorMessages":[],"errors":{"customfield_10300":"Link da PR é obrigatório."}}', isError: true }
          c.status = t.to
          c.fields = { ...c.fields, ...fields }
          return ok({ ok: true })
        }
      }
    } catch (e) {
      return { text: e instanceof Error ? e.message : String(e), isError: true }
    }
    return { text: `Ferramenta desconhecida: ${name}`, isError: true }
  }
}
