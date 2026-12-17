// Painel do projeto (SPEC seção 14): quadro com colunas.
// Cards de tarefa: o Paulo cria, edita, arrasta e exclui pela tela; o Claude também mexe pelas
// ferramentas do app. Cards de worker: automáticos, com os dados do próprio app (nunca dependem
// do Claude nem do Paulo). Resumo: contagens calculadas.
// Ordem das tarefas: a do array `tarefas` (dentro de cada coluna, de cima para baixo).
// Fluxo pelo Painel (SPEC 17b, item 2a): o card sabe a etapa, o worker e o arquivo ligados.

export type Coluna = 'afazer' | 'fazendo' | 'validacao' | 'pronto'
export const COLUNAS: Coluna[] = ['afazer', 'fazendo', 'validacao', 'pronto']
export const COLUNA_NOME: Record<Coluna, string> = {
  afazer: 'A fazer',
  fazendo: 'Fazendo',
  validacao: 'Validação',
  pronto: 'Pronto'
}

export interface Tarefa {
  id: string
  titulo: string
  coluna: Coluna
  resumo?: string
  atualizadoEm: number
  /** Quando o Paulo mexeu por último pela tela (o ver_painel conta ao Claude). */
  porPaulo?: number
  /** Etapa do fluxo (id de uma etapa do projeto). Sem etapa: tarefa simples, sem worker. */
  etapa?: string
  /** Worker do card (conversa do Painel, não de uma conversa principal). */
  workerId?: string
  /** Arquivo .md ligado ao card (caminho completo). */
  arquivo?: string
  /** Branch base onde o trabalho é juntado (vazio = a do projeto). */
  base?: string
  /** O merge na base deu conflito: o worker precisa resolver. */
  conflito?: boolean
  /** Card criado a partir de uma task da spec: `<card da spec>#T1` (para não duplicar). */
  origem?: string
  /** De que trabalho o card é (título do card da spec que gerou a task). Fica no card mesmo se a spec for excluída. */
  assunto?: string
  /** Já virou cards de task (não divide de novo). */
  dividido?: boolean
}

/** Novidade de um card para a conversa principal (resumo curto, nunca o texto inteiro do worker). */
export interface Novidade {
  em: number
  texto: string
}

export interface Teste {
  caso: string
  status: 'passou' | 'falhou' | 'pendente'
  obs: string
}

export interface PainelData {
  tarefas: Tarefa[]
  testes: Teste[]
  notas: string
  atualizadoEm: number
  /** A ordem do array já é a do quadro (antes era pela hora da última mudança). */
  ordenado?: boolean
  /** Tarefas que o Paulo excluiu pela tela (as 10 últimas), para o ver_painel. */
  excluidasPeloPaulo?: { titulo: string; em: number }[]
  /** Colunas já convertidas para A fazer / Fazendo / Validação / Pronto. */
  colunasV2?: boolean
  /** Novidades dos cards e workers (as 30 últimas), para a próxima mensagem do Paulo na conversa principal. */
  novidades?: Novidade[]
}

/** Worker como o app conhece (para o card automático). */
export interface WorkerInfo {
  id: string
  parentId: string
  titulo: string
  status: string
  agente?: string
  resumo?: string
  pasta?: string
  branch?: string
  atualizadoEm?: number
}

/** Worker ligado a um card (para mostrar o status e abrir a conversa). */
export interface Ligado {
  status: string
  agente?: string
}

export interface Card {
  id: string
  tipo: 'tarefa' | 'worker'
  titulo: string
  resumo?: string
  /** Só nos cards de worker. */
  worker?: { status: string; agente?: string; pasta?: string; branch?: string; conversaId: string; parentId: string }
  /** Só nas tarefas do fluxo. */
  etapa?: { id: string; nome: string }
  ligado?: Ligado & { conversaId: string }
  arquivo?: string
  base?: string
  conflito?: boolean
  /** De que trabalho o card é (a spec que gerou a task). */
  assunto?: string
}

export interface PainelView {
  atualizadoEm: number
  resumo: { label: string; n: number; tone: 'neutral' | 'accent' | 'attention' | 'ok' | 'fail' }[]
  colunas: { id: Coluna; nome: string; cards: Card[] }[]
  testes: Teste[]
  notas: string
}

export const emptyPainel = (): PainelData => ({ tarefas: [], testes: [], notas: '', atualizadoEm: 0 })

/** Coluna de um worker pelo status da conversa dele. */
export function workerColumn(status: string): Coluna {
  if (status === 'trabalhando' || status === 'pausado') return 'fazendo'
  if (status === 'esperando') return 'validacao'
  if (status === 'concluido') return 'pronto'
  return 'afazer'
}

export function buildPainel(
  data: PainelData,
  workers: WorkerInfo[],
  etapas: { id: string; nome: string }[] = [],
  ligados: Record<string, Ligado> = {}
): PainelView {
  const cols = new Map<Coluna, Card[]>(COLUNAS.map((c) => [c, []]))
  for (const w of workers)
    cols.get(workerColumn(w.status))!.push({
      id: `w:${w.id}`,
      tipo: 'worker',
      titulo: w.titulo,
      resumo: w.resumo,
      worker: { status: w.status, agente: w.agente, pasta: w.pasta, branch: w.branch, conversaId: w.id, parentId: w.parentId }
    })
  const tarefas = data.ordenado ? data.tarefas : [...data.tarefas].sort((a, b) => a.atualizadoEm - b.atualizadoEm)
  for (const t of tarefas) {
    const etapa = t.etapa ? etapas.find((e) => e.id === t.etapa) : undefined
    const ligado = t.workerId ? ligados[t.workerId] : undefined
    cols.get(t.coluna)!.push({
      id: t.id,
      tipo: 'tarefa',
      titulo: t.titulo,
      resumo: t.resumo,
      ...(etapa ? { etapa: { id: etapa.id, nome: etapa.nome } } : {}),
      ...(ligado ? { ligado: { ...ligado, conversaId: t.workerId! } } : {}),
      ...(t.arquivo ? { arquivo: t.arquivo } : {}),
      ...(t.base ? { base: t.base } : {}),
      ...(t.conflito ? { conflito: true } : {}),
      ...(t.assunto ? { assunto: t.assunto } : {})
    })
  }
  const count = (c: Coluna): number => cols.get(c)!.length
  const passou = data.testes.filter((t) => t.status === 'passou').length
  const falhou = data.testes.filter((t) => t.status === 'falhou').length
  const resumo: PainelView['resumo'] = [
    { label: 'a fazer', n: count('afazer'), tone: 'neutral' },
    { label: 'fazendo', n: count('fazendo'), tone: 'accent' },
    { label: 'validação', n: count('validacao'), tone: 'attention' },
    { label: 'pronto', n: count('pronto'), tone: 'ok' }
  ]
  if (data.testes.length) {
    resumo.push({ label: 'testes passaram', n: passou, tone: 'ok' })
    resumo.push({ label: 'testes falharam', n: falhou, tone: falhou ? 'fail' : 'neutral' })
  }
  const latest = Math.max(data.atualizadoEm, ...workers.map((w) => w.atualizadoEm ?? 0))
  return {
    atualizadoEm: latest,
    resumo,
    colunas: COLUNAS.map((id) => ({ id, nome: COLUNA_NOME[id], cards: cols.get(id)! })),
    testes: data.testes,
    notas: data.notas
  }
}

/** Nome de coluna vindo do Claude ("Fazendo", "pronto", "validação"…); aceita os nomes antigos. */
export function parseColuna(raw: string): Coluna {
  const s = raw
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
  if (/^(a ?fazer|todo|to do|backlog)/.test(s)) return 'afazer'
  if (/^(em )?andamento|^fazendo|^doing|^in progress/.test(s)) return 'fazendo'
  if (/^(esperando|aguardando|bloquead|voce|validacao|validar|revisao|review)/.test(s)) return 'validacao'
  if (/^(pront|feit|done|conclu)/.test(s)) return 'pronto'
  throw new Error(`Coluna desconhecida "${raw}". Use: A fazer, Fazendo, Validação, Pronto.`)
}

/** Painéis antigos: Em andamento vira Fazendo e Esperando você vira Validação (uma vez). */
export function converterColunas(data: PainelData): boolean {
  if (data.colunasV2) return false
  const antigo: Record<string, Coluna> = { andamento: 'fazendo', voce: 'validacao' }
  for (const t of data.tarefas) {
    const c = antigo[t.coluna as string]
    if (c) t.coluna = c
    else if (!(COLUNAS as string[]).includes(t.coluna)) t.coluna = 'afazer'
  }
  data.colunasV2 = true
  return true
}

const MAX_NOVIDADES = 30

/** Guarda uma novidade (uma linha) para a próxima mensagem do Paulo na conversa principal. */
export function anotarNovidade(data: PainelData, texto: string, em = Date.now()): void {
  const t = texto.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (!t) return
  data.novidades = [...(data.novidades ?? []), { em, texto: t }].slice(-MAX_NOVIDADES)
}

export function novidadesDesde(data: PainelData, desde: number): Novidade[] {
  return (data.novidades ?? []).filter((n) => n.em > desde)
}

/**
 * Cards de task criados antes do campo `assunto`: pega o título do card da spec (pela `origem`)
 * enquanto ele ainda existe. Devolve se mudou algo.
 */
export function preencherAssuntos(data: PainelData): boolean {
  let mudou = false
  for (const t of data.tarefas) {
    if (t.assunto || !t.origem) continue
    const spec = data.tarefas.find((x) => x.id === t.origem!.split('#')[0])
    if (!spec || spec === t) continue
    t.assunto = spec.titulo
    mudou = true
  }
  return mudou
}

/** Painéis antigos: passa a ordem para o array (pela hora da última mudança, como era exibido). */
export function normalizarOrdem(data: PainelData): void {
  if (data.ordenado) return
  data.tarefas.sort((a, b) => a.atualizadoEm - b.atualizadoEm)
  data.ordenado = true
}

/**
 * Move a tarefa para `coluna`, na `posicao` entre as tarefas dessa coluna (0 = topo).
 * Sem posição (ou além do fim): vai para o fim da coluna. Devolve o array novo.
 */
export function moverTarefa(tarefas: Tarefa[], id: string, coluna: Coluna, posicao?: number): Tarefa[] {
  const t = tarefas.find((x) => x.id === id)
  if (!t) throw new Error(`Não achei a tarefa ${id}.`)
  const rest = tarefas.filter((x) => x !== t)
  const naColuna = rest.filter((x) => x.coluna === coluna)
  const pos = posicao === undefined ? naColuna.length : Math.max(0, Math.min(Math.floor(posicao), naColuna.length))
  const at =
    pos < naColuna.length ? rest.indexOf(naColuna[pos]) : naColuna.length ? rest.indexOf(naColuna[naColuna.length - 1]) + 1 : rest.length
  rest.splice(at, 0, { ...t, coluna })
  return rest
}

/** Título e resumo vindos da tela ou do Claude: sem espaços sobrando, com limite. */
export function limparTitulo(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim() : ''
  if (!s) throw new Error('A tarefa precisa de um título.')
  return s.slice(0, 200)
}

export function limparResumo(raw: unknown): string | undefined {
  const s = typeof raw === 'string' ? raw.trim() : ''
  return s ? s.slice(0, 2000) : undefined
}
