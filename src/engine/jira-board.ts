// Painel do Jira (SPEC seção 15): lógica pura, sem rede. Recebe o que o MCP da Atlassian
// devolve (JSON da API do Jira) e monta o quadro, os campos das transições e o contexto do card.
import type {
  JiraBoard,
  JiraCard,
  JiraCategoria,
  JiraColuna,
  JiraField,
  JiraTransition
} from '../renderer/src/api/types.ts'

// ---------- tipos crus da API do Jira (só o que o app usa) ----------

export interface RawIssue {
  id?: string
  key: string
  fields?: Record<string, unknown> & {
    summary?: string
    status?: { id?: string; name?: string; statusCategory?: { key?: string; name?: string } }
    issuetype?: { name?: string; iconUrl?: string; subtask?: boolean; hierarchyLevel?: number }
    priority?: { name?: string; iconUrl?: string } | null
    parent?: { key?: string; fields?: { summary?: string; issuetype?: { name?: string; hierarchyLevel?: number } } }
    project?: { key?: string; name?: string }
    updated?: string
    labels?: string[]
  }
}

export interface RawFieldMeta {
  required?: boolean
  name?: string
  key?: string
  fieldId?: string
  hasDefaultValue?: boolean
  schema?: { type?: string; items?: string; system?: string; custom?: string }
  allowedValues?: { id?: string; name?: string; value?: string; disabled?: boolean }[]
}

export interface RawTransition {
  id: string
  name?: string
  to?: { id?: string; name?: string; statusCategory?: { key?: string } }
  fields?: Record<string, RawFieldMeta>
  isAvailable?: boolean
}

// ---------- quadro ----------

const CATEGORIA: Record<string, JiraCategoria> = { new: 'afazer', indeterminate: 'andamento', done: 'pronto' }
const CATEGORIA_ORDEM: JiraCategoria[] = ['afazer', 'andamento', 'pronto']

/**
 * Ordem das colunas do fluxo do NE (boards 150 e 151), para o quadro seguir o caminho do card.
 * Status que não estão aqui entram depois, na ordem da categoria e do nome.
 */
export const ORDEM_FLUXO = [
  'backlog',
  'descoberta',
  'descoberta finalizada',
  'pronto para refinamento',
  'refinamento técnico',
  'plano de teste',
  'pronto para desenvolvimento',
  'em desenvolvimento',
  'code review',
  'revisão de código',
  'em teste',
  'teste',
  'homologação',
  'validar sac',
  'pronto para deploy',
  'pronto',
  'concluído'
]

const norm = (s: string): string => s.trim().toLowerCase()

export function categoriaDe(key: string | undefined): JiraCategoria {
  return CATEGORIA[key ?? ''] ?? 'andamento'
}

/** Endereço do card no Jira (o site vem de getAccessibleAtlassianResources). */
export function issueUrl(siteUrl: string, key: string): string {
  return `${siteUrl.replace(/\/+$/, '')}/browse/${encodeURIComponent(key)}`
}

function isEpic(t: { name?: string; hierarchyLevel?: number } | undefined): boolean {
  if (!t) return false
  return t.hierarchyLevel === 1 || /^(epic|épico)$/i.test(t.name ?? '')
}

export function toCard(issue: RawIssue, siteUrl: string): JiraCard {
  const f = issue.fields ?? {}
  const parent = f.parent
  const epicLink = typeof f.customfield_10014 === 'string' ? f.customfield_10014 : undefined
  const epico = parent?.key && isEpic(parent.fields?.issuetype)
    ? { key: parent.key, titulo: parent.fields?.summary ?? parent.key }
    : epicLink
      ? { key: epicLink, titulo: epicLink }
      : undefined
  return {
    key: issue.key,
    titulo: f.summary ?? issue.key,
    tipo: f.issuetype?.name ?? 'Card',
    prioridade: f.priority?.name,
    epico,
    url: issueUrl(siteUrl, issue.key),
    status: f.status?.name ?? 'Sem status',
    categoria: categoriaDe(f.status?.statusCategory?.key),
    projeto: f.project?.key ?? issue.key.split('-')[0],
    atualizadoEm: f.updated ? Date.parse(f.updated) || undefined : undefined
  }
}

/** Ordem das colunas: categoria (a fazer, andamento, pronto), depois o fluxo do NE, depois o nome. */
export function compareColunas(a: { nome: string; categoria: JiraCategoria }, b: { nome: string; categoria: JiraCategoria }): number {
  const c = CATEGORIA_ORDEM.indexOf(a.categoria) - CATEGORIA_ORDEM.indexOf(b.categoria)
  if (c) return c
  const ia = ORDEM_FLUXO.indexOf(norm(a.nome))
  const ib = ORDEM_FLUXO.indexOf(norm(b.nome))
  if (ia !== ib) return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib)
  return a.nome.localeCompare(b.nome, 'pt-BR')
}

const PRIORIDADE = ['highest', 'mais alta', 'high', 'alta', 'medium', 'média', 'low', 'baixa', 'lowest', 'mais baixa']
const prioridadeRank = (p?: string): number => {
  const i = PRIORIDADE.indexOf(norm(p ?? ''))
  return i < 0 ? 4 : i
}

/**
 * Monta o quadro: uma coluna por status (agrupada pela categoria do Jira), cards por prioridade e
 * depois pelo mais recente. `projetos` filtra (vazio = todos); a lista de projetos disponíveis vem
 * de todos os cards, para os chips de filtro.
 */
export function buildBoard(issues: RawIssue[], siteUrl: string, projetos: string[] = [], agora = Date.now()): JiraBoard {
  const all = issues.map((i) => toCard(i, siteUrl))
  const disponiveis = [...new Set(all.map((c) => c.projeto))].sort()
  const filtro = projetos.filter((p) => disponiveis.includes(p))
  const cards = filtro.length ? all.filter((c) => filtro.includes(c.projeto)) : all
  const cols = new Map<string, JiraColuna>()
  for (const card of cards) {
    const id = norm(card.status)
    let col = cols.get(id)
    if (!col) {
      col = { id, nome: card.status, categoria: card.categoria, cards: [] }
      cols.set(id, col)
    }
    col.cards.push(card)
  }
  for (const col of cols.values())
    col.cards.sort((a, b) => prioridadeRank(a.prioridade) - prioridadeRank(b.prioridade) || (b.atualizadoEm ?? 0) - (a.atualizadoEm ?? 0))
  const d = new Date(agora)
  return {
    atualizadoAs: `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`,
    colunas: [...cols.values()].sort(compareColunas),
    projetos: disponiveis,
    filtro,
    total: cards.length
  }
}

/** JQL dos cards do Paulo: atribuídos a ele, abertos ou resolvidos na última semana. */
export function boardJql(projetos: string[] = []): string {
  const safe = projetos.filter((p) => /^[A-Z][A-Z0-9_]{0,19}$/.test(p))
  const proj = safe.length ? ` AND project in (${safe.join(', ')})` : ''
  return `assignee = currentUser()${proj} AND (statusCategory != Done OR resolved >= -7d) ORDER BY updated DESC`
}

export const BOARD_FIELDS = ['summary', 'status', 'issuetype', 'priority', 'parent', 'project', 'updated', 'labels', 'customfield_10014']

// ---------- transições e campos obrigatórios ----------

/** Campos que o validador do fluxo do NE exige e que não aparecem na tela da transição (ver skill jira). */
export const VALIDADORES_NE: Record<string, string[]> = {
  '251': ['customfield_10073'],
  '231': ['customfield_10117', 'labels', 'customfield_10073', 'customfield_10232'],
  '101': ['customfield_10225', 'customfield_10130'],
  '111': ['customfield_10169'],
  '121': ['customfield_10228']
}

/** Como o app conhece esses campos, caso o Jira não devolva a descrição deles. */
export const CAMPOS_CONHECIDOS: Record<string, RawFieldMeta> = {
  customfield_10073: { name: 'Critério de aceitação', schema: { type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' } },
  customfield_10232: { name: 'Solução técnica', schema: { type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' } },
  customfield_10117: {
    name: 'Tamanho',
    schema: { type: 'option' },
    allowedValues: [
      { id: '10210', value: 'PP' },
      { id: '10211', value: 'P' },
      { id: '10212', value: 'M' },
      { id: '10213', value: 'G' },
      { id: '10214', value: 'GG' },
      { id: '10215', value: 'XG' }
    ]
  },
  labels: { name: 'Categoria (etiquetas)', schema: { type: 'array', items: 'string', system: 'labels' } },
  customfield_10225: { name: 'Data de entrega (engenharia)', schema: { type: 'date' } },
  customfield_10130: { name: 'Categorias', schema: { type: 'option' } },
  customfield_10169: { name: 'Histórico de PRs', schema: { type: 'string', custom: 'com.atlassian.jira.plugin.system.customfieldtypes:textarea' } },
  customfield_10228: { name: 'Aprovadores da PR', schema: { type: 'array', items: 'user' } }
}

const LONG_SYSTEM = new Set(['description', 'environment'])
const SKIP_SYSTEM = new Set(['issuetype', 'project', 'summary', 'reporter', 'attachment', 'issuelinks'])

/** Traduz a descrição de um campo do Jira para o formulário curto do app. */
export function toField(id: string, meta: RawFieldMeta, required = !!meta.required): JiraField | undefined {
  const s = meta.schema ?? {}
  if (s.system && SKIP_SYSTEM.has(s.system)) return undefined
  const nome = meta.name ?? id
  const opcoes = meta.allowedValues
    ?.filter((v) => !v.disabled && v.id)
    .map((v) => ({ id: String(v.id), nome: String(v.name ?? v.value ?? v.id) }))
  let tipo: JiraField['tipo']
  if (s.type === 'array' && (s.items === 'string' || s.system === 'labels') && !opcoes?.length) tipo = 'etiquetas'
  else if (s.type === 'array' && opcoes?.length) tipo = 'opcoes'
  else if (opcoes?.length) tipo = 'opcao'
  else if (s.type === 'date' || s.type === 'datetime') tipo = 'data'
  else if (s.type === 'number') tipo = 'numero'
  else if (s.type === 'string' && (LONG_SYSTEM.has(s.system ?? '') || /textarea/.test(s.custom ?? ''))) tipo = 'texto-longo'
  else if (s.type === 'string') tipo = 'texto'
  else if (s.type === 'option' || s.type === 'array') tipo = 'no-jira' // sem opções conhecidas: só pelo Jira
  else tipo = 'no-jira' // usuário, anexo e outros: preencher no Jira
  return { id, nome, tipo, obrigatorio: required, ...(opcoes?.length ? { opcoes } : {}), ...(s.type === 'datetime' ? { comHora: true } : {}) }
}

/** O campo está vazio no card (para o validador do NE só pedir o que falta). */
export function isEmptyValue(v: unknown): boolean {
  if (v === null || v === undefined || v === '') return true
  if (Array.isArray(v)) return v.length === 0
  if (typeof v === 'object' && (v as { type?: string }).type === 'doc') return adfToText(v).trim() === ''
  return false
}

/**
 * Transições disponíveis, com os campos obrigatórios que o app precisa pedir: os da tela da
 * transição (required) e, no NE, os do validador que o card ainda não tem.
 */
export function toTransitions(
  raw: RawTransition[],
  issue?: { projeto?: string; fields?: Record<string, unknown>; editmeta?: Record<string, RawFieldMeta> }
): JiraTransition[] {
  return raw
    .filter((t) => t.isAvailable !== false)
    .map((t) => {
      const campos: JiraField[] = []
      for (const [id, meta] of Object.entries(t.fields ?? {})) {
        if (!meta.required || meta.hasDefaultValue) continue
        const f = toField(id, meta, true)
        if (f) campos.push(f)
      }
      if (issue?.projeto === 'NE')
        for (const id of VALIDADORES_NE[t.id] ?? []) {
          if (campos.some((c) => c.id === id) || !isEmptyValue(issue.fields?.[id])) continue
          const meta = { ...CAMPOS_CONHECIDOS[id], ...issue.editmeta?.[id] }
          if (!meta.allowedValues?.length && CAMPOS_CONHECIDOS[id]?.allowedValues) meta.allowedValues = CAMPOS_CONHECIDOS[id].allowedValues
          if (!meta.name) meta.name = CAMPOS_CONHECIDOS[id]?.name
          const f = toField(id, meta, true)
          if (f) campos.push(f)
        }
      return {
        id: t.id,
        nome: t.name ?? t.to?.name ?? t.id,
        para: t.to?.name ?? t.name ?? '',
        paraCategoria: categoriaDe(t.to?.statusCategory?.key),
        campos
      }
    })
}

/** Transição que leva o card para a coluna onde ele foi solto (pelo nome do status). */
export function transitionTo(transitions: JiraTransition[], status: string): JiraTransition | undefined {
  return transitions.find((t) => norm(t.para) === norm(status))
}

/** Texto simples em ADF (Atlassian Document Format), um parágrafo por bloco. */
export function textToAdf(text: string): Record<string, unknown> {
  const paras = text.replace(/\r/g, '').split(/\n{2,}/).map((p) => p.trim()).filter(Boolean)
  return {
    type: 'doc',
    version: 1,
    content: paras.map((p) => {
      const lines = p.split('\n')
      const content: Record<string, unknown>[] = []
      lines.forEach((l, i) => {
        if (i) content.push({ type: 'hardBreak' })
        if (l) content.push({ type: 'text', text: l })
      })
      return { type: 'paragraph', content }
    })
  }
}

/**
 * Valores do formulário para o corpo da transição (`fields` da API do Jira).
 * Lança erro com os nomes dos obrigatórios vazios (o formulário mostra antes de enviar).
 */
export function fieldValues(campos: JiraField[], valores: Record<string, string | string[] | undefined>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const faltando: string[] = []
  for (const c of campos) {
    const raw = valores[c.id]
    const list = (Array.isArray(raw) ? raw : String(raw ?? '').split(c.tipo === 'etiquetas' ? /[,\s]+/ : /,/))
      .map((x) => x.trim())
      .filter(Boolean)
    const text = Array.isArray(raw) ? raw.join(', ') : String(raw ?? '').trim()
    if (c.tipo === 'no-jira') continue
    if (!text && !list.length) {
      if (c.obrigatorio) faltando.push(c.nome)
      continue
    }
    switch (c.tipo) {
      case 'texto':
        out[c.id] = text
        break
      case 'texto-longo':
        out[c.id] = textToAdf(text)
        break
      case 'numero': {
        const n = Number(text.replace(',', '.'))
        if (!Number.isFinite(n)) throw new Error(`${c.nome}: use um número.`)
        out[c.id] = n
        break
      }
      case 'data':
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`${c.nome}: use uma data (AAAA-MM-DD).`)
        out[c.id] = c.comHora ? `${text}T12:00:00.000+0000` : text
        break
      case 'opcao':
        if (!c.opcoes?.some((o) => o.id === text)) throw new Error(`${c.nome}: escolha uma das opções.`)
        out[c.id] = { id: text }
        break
      case 'opcoes':
        out[c.id] = list.filter((id) => c.opcoes?.some((o) => o.id === id)).map((id) => ({ id }))
        break
      case 'etiquetas':
        out[c.id] = list.map((l) => l.replace(/\s+/g, '-'))
        break
    }
  }
  if (faltando.length) throw new Error(`Preencha: ${faltando.join(', ')}.`)
  return out
}

/**
 * Erro do Jira numa transição ({"errorMessages":[…],"errors":{campo: msg}}), vindo do MCP como
 * texto. Devolve a mensagem para a tela e os ids dos campos apontados.
 */
export function parseJiraError(text: string): { mensagem: string; campos: string[] } {
  let data: { errorMessages?: string[]; errors?: Record<string, string>; message?: string } | undefined
  const m = text.match(/\{[\s\S]*\}/)
  if (m)
    try {
      data = JSON.parse(m[0])
    } catch {
      data = undefined
    }
  if (!data) return { mensagem: text.trim().slice(0, 500) || 'O Jira recusou a mudança.', campos: [] }
  const partes = [...(data.errorMessages ?? []), ...Object.values(data.errors ?? {}), ...(data.message ? [data.message] : [])]
  return { mensagem: partes.join(' ').trim() || 'O Jira recusou a mudança.', campos: Object.keys(data.errors ?? {}) }
}

// ---------- contexto do card para a conversa ----------

type Adf = { type?: string; text?: string; content?: Adf[]; attrs?: Record<string, unknown> }

/** ADF para texto simples em markdown leve (descrição, critérios e comentários). */
export function adfToText(node: unknown): string {
  if (typeof node === 'string') return node
  if (!node || typeof node !== 'object') return ''
  const n = node as Adf
  const kids = (sep = ''): string => (n.content ?? []).map(adfToText).join(sep)
  switch (n.type) {
    case 'doc':
      return (n.content ?? []).map(adfToText).filter((s) => s.trim()).join('\n\n')
    case 'text':
      return n.text ?? ''
    case 'hardBreak':
      return '\n'
    case 'paragraph':
      return kids()
    case 'heading':
      return `${'#'.repeat(Number(n.attrs?.level ?? 2))} ${kids()}`
    case 'bulletList':
      return (n.content ?? []).map((li) => `- ${adfToText(li).replace(/\n/g, '\n  ')}`).join('\n')
    case 'orderedList':
      return (n.content ?? []).map((li, i) => `${i + 1}. ${adfToText(li).replace(/\n/g, '\n   ')}`).join('\n')
    case 'listItem':
      return (n.content ?? []).map(adfToText).join('\n')
    case 'codeBlock':
      return '```\n' + kids() + '\n```'
    case 'blockquote':
      return kids('\n').split('\n').map((l) => `> ${l}`).join('\n')
    case 'mention':
      return String(n.attrs?.text ?? '@alguém')
    case 'emoji':
      return String(n.attrs?.text ?? '')
    case 'inlineCard':
    case 'blockCard':
      return String(n.attrs?.url ?? '')
    case 'status':
      return `[${String(n.attrs?.text ?? '')}]`
    case 'rule':
      return '---'
    case 'table':
      return (n.content ?? []).map((row) => (row.content ?? []).map((cell) => adfToText(cell).replace(/\n+/g, ' ')).join(' | ')).join('\n')
    case 'media':
    case 'mediaSingle':
    case 'mediaGroup':
      return '(imagem no card)'
    default:
      return kids()
  }
}

const IDS_CRITERIO = ['customfield_10073']

export interface IssueContext {
  key: string
  titulo: string
  /** Texto que vai para a conversa (primeira mensagem). */
  texto: string
  /** Versão curta para o "+" inteligente decidir a frente. */
  resumo: string
}

/** Monta o contexto do card: descrição, critérios de aceite e comentários recentes. */
export function issueContext(issue: RawIssue & { names?: Record<string, string> }, siteUrl: string, maxComentarios = 5): IssueContext {
  const f = issue.fields ?? {}
  const card = toCard(issue, siteUrl)
  const names = issue.names ?? {}
  const criterioId =
    Object.keys(names).find((id) => /crit[eé]rio/i.test(names[id]) && !isEmptyValue(f[id])) ?? IDS_CRITERIO.find((id) => !isEmptyValue(f[id]))
  const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max).trimEnd()}\n(…cortado; o resto está no Jira)` : s)
  const descricao = cut(adfToText(f.description).trim(), 6000)
  const criterios = criterioId ? cut(adfToText(f[criterioId]).trim(), 4000) : ''
  const comment = f.comment as { comments?: { author?: { displayName?: string }; created?: string; body?: unknown }[] } | undefined
  const comentarios = (comment?.comments ?? []).slice(-maxComentarios).map((c) => {
    const d = c.created ? new Date(c.created) : undefined
    const quando = d && !Number.isNaN(d.getTime()) ? ` (${d.toLocaleDateString('pt-BR')})` : ''
    return `- ${c.author?.displayName ?? 'Alguém'}${quando}: ${cut(adfToText(c.body).trim(), 1500).replace(/\n/g, '\n  ')}`
  })
  const meta = [card.tipo, card.prioridade && `prioridade ${card.prioridade}`, `status ${card.status}`, card.epico && `épico ${card.epico.key} (${card.epico.titulo})`]
    .filter(Boolean)
    .join(' · ')
  const texto = [
    `Vamos trabalhar no card ${card.key}: ${card.titulo}`,
    `${card.url}\n${meta}`,
    `## Descrição\n${descricao || '(sem descrição)'}`,
    `## Critérios de aceite\n${criterios || '(sem critérios de aceite no card)'}`,
    `## Comentários recentes\n${comentarios.length ? comentarios.join('\n') : '(nenhum comentário)'}`,
    'Contexto trazido do Jira pelo Paulooza. Resuma o card em poucas linhas e diga por onde começar; não mexa no card sem eu pedir.'
  ].join('\n\n')
  const resumo = `Card ${card.key} do Jira: ${card.titulo}. ${card.tipo}${card.epico ? `, épico ${card.epico.titulo}` : ''}. ${descricao.slice(0, 400)}`
  return { key: card.key, titulo: card.titulo, texto, resumo }
}

export const ISSUE_CONTEXT_FIELDS = ['summary', 'description', 'status', 'issuetype', 'priority', 'parent', 'project', 'comment', 'labels', 'customfield_10014', ...IDS_CRITERIO]
