// Checar → agir → pensar (SPEC seção 17b, etapa 3): a checagem de um agente automático roda no motor,
// em código, sem modelo. O Claude só é acordado quando a fotografia do Jira mudou desde a última vez.
// Lógica pura (sem rede), para os testes rodarem com `node --test`.
import type { JiraBoard } from '../renderer/src/api/types.ts'

/** O que o agente vigia no Jira: cards nestes status (nomes sem diferenciar maiúsculas). */
export interface ChecagemJira {
  tipo: 'jira'
  /** Status de revisão (ex.: "Code Review"). */
  review: string[]
  /** Status de aprovado (ex.: "Aprovado", "Pronto para deploy"). */
  aprovados: string[]
}

export type Checagem = ChecagemJira

/** Card vigiado: chave -> status e título. */
export type Foto = Record<string, { status: string; titulo: string; grupo: 'review' | 'aprovado' }>

export interface Diferenca {
  /** Há algo para o modelo pensar? */
  novidade: boolean
  entraram: string[]
  mudaram: string[]
  sairam: string[]
  /** Texto curto para o prompt. */
  texto: string
}

const norm = (s: string): string => s.trim().toLowerCase()

export function checagemProblem(c: Checagem | undefined): string | undefined {
  if (!c) return undefined
  if (c.tipo !== 'jira') return 'Tipo de checagem desconhecido.'
  const lista = (l: unknown): boolean => Array.isArray(l) && l.every((x) => typeof x === 'string')
  if (!lista(c.review) || !lista(c.aprovados)) return 'Informe os status de revisão e de aprovado como listas.'
  if (!c.review.some((s) => s.trim()) && !c.aprovados.some((s) => s.trim())) return 'Diga ao menos um status para vigiar (revisão ou aprovado).'
  return undefined
}

export function limparChecagem(c: Checagem): Checagem {
  const l = (xs: string[]): string[] => [...new Set(xs.map((s) => s.trim()).filter(Boolean))]
  return { tipo: 'jira', review: l(c.review), aprovados: l(c.aprovados) }
}

/** Fotografia dos cards que estão nos status vigiados. */
export function fotografar(board: JiraBoard, c: Checagem): Foto {
  const review = new Set(c.review.map(norm))
  const aprovados = new Set(c.aprovados.map(norm))
  const foto: Foto = {}
  for (const col of board.colunas)
    for (const card of col.cards) {
      const s = norm(card.status)
      const grupo = review.has(s) ? 'review' : aprovados.has(s) ? 'aprovado' : undefined
      if (grupo) foto[card.key] = { status: card.status, titulo: card.titulo, grupo }
    }
  return foto
}

/** Compara com a última fotografia. Sem fotografia anterior (1ª vez), tudo que está lá é novidade. */
export function comparar(anterior: Foto | undefined, atual: Foto): Diferenca {
  const ant = anterior ?? {}
  const entraram: string[] = []
  const mudaram: string[] = []
  const sairam: string[] = []
  for (const [k, v] of Object.entries(atual)) {
    if (!ant[k]) entraram.push(k)
    else if (norm(ant[k].status) !== norm(v.status)) mudaram.push(k)
  }
  for (const k of Object.keys(ant)) if (!atual[k]) sairam.push(k)
  const linha = (k: string, f: Foto): string => `- ${k} · ${f[k].titulo} (${f[k].status})`
  const partes: string[] = []
  if (entraram.length) partes.push(`Entraram nos status vigiados:\n${entraram.map((k) => linha(k, atual)).join('\n')}`)
  if (mudaram.length) partes.push(`Mudaram de status:\n${mudaram.map((k) => linha(k, atual)).join('\n')}`)
  if (sairam.length) partes.push(`Saíram dos status vigiados (já não estão lá): ${sairam.map((k) => `${k} (${ant[k].titulo})`).join('; ')}`)
  // Só sair de lá não pede julgamento: o card foi resolvido por alguém. Entrar ou mudar, sim.
  return { novidade: entraram.length + mudaram.length > 0, entraram, mudaram, sairam, texto: partes.join('\n\n') }
}

/** Trecho extra do prompt quando a checagem achou novidade (o "pensar" do checar → agir → pensar). */
export function promptChecagem(c: Checagem, atual: Foto, d: Diferenca): string {
  const todos = Object.entries(atual)
    .map(([k, v]) => `- ${k} · ${v.titulo} (${v.status}, ${v.grupo === 'review' ? 'revisão' : 'aprovado'})`)
    .join('\n')
  return [
    'A checagem automática (sem modelo) já olhou o Jira e achou novidade desde a última execução:',
    d.texto,
    '',
    `Todos os cards vigiados agora (revisão: ${c.review.join(', ') || '—'}; aprovados: ${c.aprovados.join(', ') || '—'}):`,
    todos || '(nenhum)',
    '',
    'Não refaça a busca geral: parta desta lista. Leia só os cards que precisar para decidir. Mover um card no Jira só se as instruções pedirem (o app pede a permissão do Paulo).'
  ].join('\n')
}
