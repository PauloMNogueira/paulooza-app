// Fluxo pelo Painel (SPEC 17b, item 2a): o card é quem orquestra.
// Regras puras, sem o resto do motor, para os testes rodarem com `node --test`:
//   etapas do projeto, aprovar (Validação → Pronto), tasks da spec viram cards,
//   prompt do worker do card e o resumo do quadro para a conversa principal.

/** Etapa do fluxo do projeto (ex.: Spec, Tasks, Execução, QA). */
export interface Etapa {
  id: string
  nome: string
  /** Agente nomeado do perfil (vazio = Claude normal). */
  agente?: string
  /** Modelo (mesma lista do seletor; vazio = o do agente ou o padrão da conta). */
  modelo?: string
  /** Instrução curta que vai para o worker da etapa. */
  instrucao?: string
}

export const MAX_ETAPAS = 8

/** Padrão para projeto novo (e para os que ainda não configuraram): todas no Sonnet (decisão do Paulo, 08/12/2026). */
export function etapasPadrao(): Etapa[] {
  return [
    {
      id: 'spec',
      modelo: 'sonnet',
      nome: 'Spec',
      instrucao:
        'Escreva a especificação num arquivo .md (ex.: docs/specs/<assunto>.md): objetivo, escopo, regras e critérios de aceitação. Ligue o arquivo ao card.'
    },
    {
      id: 'tasks',
      modelo: 'sonnet',
      nome: 'Tasks',
      instrucao:
        'Acrescente ao arquivo do card uma seção "## Tasks" com uma lista "- [ ] T1 · título" e, embaixo de cada item, uma linha de detalhe indentada. Tasks pequenas, que dão para fazer uma de cada vez.'
    },
    {
      id: 'execucao',
      modelo: 'sonnet',
      nome: 'Execução',
      instrucao: 'Implemente a task, rode os testes e faça commit na sua branch (sem push).'
    },
    {
      id: 'qa',
      modelo: 'sonnet',
      nome: 'QA',
      instrucao: 'Confira o que foi feito contra a spec e os critérios de aceitação: rode os testes, procure falhas e conte o que achou.'
    }
  ]
}

const slug = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30) || 'etapa'

const texto = (v: unknown, max: number): string | undefined => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  return s ? s.slice(0, max) : undefined
}

/** Etapas vindas da tela: nome obrigatório, ids estáveis e únicos, no máximo 8. */
export function limparEtapas(raw: unknown): Etapa[] {
  if (!Array.isArray(raw)) throw new Error('As etapas precisam ser uma lista.')
  if (raw.length > MAX_ETAPAS) throw new Error(`No máximo ${MAX_ETAPAS} etapas.`)
  const usados = new Set<string>()
  return raw.map((r: Record<string, unknown>) => {
    const nome = texto(r?.nome, 40)
    if (!nome) throw new Error('Toda etapa precisa de um nome.')
    let id = texto(r?.id, 40) ?? slug(nome)
    for (let n = 2; usados.has(id); n++) id = `${slug(nome)}-${n}`
    usados.add(id)
    const e: Etapa = { id, nome }
    const agente = texto(r?.agente, 80)
    const modelo = texto(r?.modelo, 80)
    const instrucao = typeof r?.instrucao === 'string' && r.instrucao.trim() ? r.instrucao.trim().slice(0, 1000) : undefined
    if (agente) e.agente = agente
    if (modelo) e.modelo = modelo
    if (instrucao) e.instrucao = instrucao
    return e
  })
}

/** Etapa pelo id ou pelo nome ("execução", "QA"). */
export function acharEtapa(etapas: Etapa[], ref: string | undefined): Etapa | undefined {
  if (!ref?.trim()) return undefined
  const r = slug(ref)
  return etapas.find((e) => e.id === ref) ?? etapas.find((e) => slug(e.nome) === r) ?? etapas.find((e) => e.id === r)
}

export type Aprovacao = { tipo: 'proxima'; etapa: Etapa } | { tipo: 'fim' }

/**
 * Aprovar (Validação → Pronto): passa para a próxima etapa (o card volta para A fazer) ou,
 * na última etapa, fica em Pronto. Etapa que sumiu da lista: fica em Pronto.
 */
export function aprovar(etapas: Etapa[], etapaId: string | undefined): Aprovacao {
  const i = etapas.findIndex((e) => e.id === etapaId)
  if (i < 0 || i === etapas.length - 1) return { tipo: 'fim' }
  return { tipo: 'proxima', etapa: etapas[i + 1] }
}

const ehEtapaDeTasks = (e: Etapa): boolean => /^(tasks?|tarefas?)$/.test(slug(e.nome))

/**
 * Etapa dos cards de task criados a partir de um card aprovado: a seguinte. Se a seguinte for a
 * própria etapa "Tasks" (a spec já veio com as tasks), pula para a depois dela.
 * Sem etapa seguinte: não cria cards.
 */
export function etapaDasTasks(etapas: Etapa[], etapaId: string | undefined): Etapa | undefined {
  const i = etapas.findIndex((e) => e.id === etapaId)
  if (i < 0) return undefined
  let next = etapas[i + 1]
  if (next && ehEtapaDeTasks(next) && etapas[i + 2]) next = etapas[i + 2]
  return next
}

// ---------- tasks da spec ----------

export interface TaskDaSpec {
  /** T1, T2… */
  id: string
  titulo: string
  detalhe?: string
  feita: boolean
}

const TASK = /^\s*[-*]\s+\[( |x|X)\]\s+(T\d+)\s*(?:·|-|–|—|:|\.)\s*(.+?)\s*$/
const TITULO_TASKS = /^##\s+(tasks|tarefas)\b/i

/**
 * Lê a seção "## Tasks" de uma spec: itens "- [ ] T1 · título" com uma linha de detalhe
 * indentada embaixo. `secao`: a seção existe (mesmo que o texto não siga o formato).
 */
export function lerTasks(md: string): { secao: boolean; tasks: TaskDaSpec[] } {
  const linhas = md.replace(/\r\n/g, '\n').split('\n')
  const ini = linhas.findIndex((l) => TITULO_TASKS.test(l.trim()))
  if (ini < 0) return { secao: false, tasks: [] }
  const tasks: TaskDaSpec[] = []
  let atual: TaskDaSpec | undefined
  for (const linha of linhas.slice(ini + 1)) {
    if (/^#{1,2}\s/.test(linha)) break // a próxima seção do mesmo nível (ou acima) termina a lista
    const m = TASK.exec(linha)
    if (m) {
      atual = { id: m[2].toUpperCase(), titulo: m[3].replace(/\*\*/g, '').trim(), feita: m[1] !== ' ' }
      if (!tasks.some((t) => t.id === atual!.id)) tasks.push(atual)
      continue
    }
    if (atual && /^(\s{2,}|\t)\S/.test(linha)) {
      const d = linha.trim().replace(/^[-*]\s+/, '')
      atual.detalhe = atual.detalhe ? `${atual.detalhe} ${d}` : d
      continue
    }
    if (linha.trim()) atual = undefined // texto solto: o próximo detalhe não é desta task
  }
  return { secao: true, tasks }
}

/** Texto da seção "## Tasks" (para o Haiku, quando a lista não segue o formato). */
export function secaoTasks(md: string): string | undefined {
  const linhas = md.replace(/\r\n/g, '\n').split('\n')
  const ini = linhas.findIndex((l) => TITULO_TASKS.test(l.trim()))
  if (ini < 0) return undefined
  const fim = linhas.findIndex((l, i) => i > ini && /^#{1,2}\s/.test(l))
  return linhas.slice(ini, fim < 0 ? undefined : fim).join('\n').trim()
}

/** Chave de origem de um card de task (para não duplicar se a aprovação rodar de novo). */
export const origemDaTask = (cardId: string, taskId: string): string => `${cardId}#${taskId}`

/** Tasks que ainda não viraram card (as feitas também ficam de fora). */
export function tasksNovas(tasks: TaskDaSpec[], cardId: string, origensExistentes: Iterable<string>): TaskDaSpec[] {
  const ja = new Set(origensExistentes)
  return tasks.filter((t) => !t.feita && !ja.has(origemDaTask(cardId, t.id)))
}

// ---------- worker do card ----------

export interface CardParaPrompt {
  titulo: string
  resumo?: string
  arquivo?: string
  base?: string
  conflito?: boolean
  /** A spec de onde a task veio. */
  assunto?: string
}

/** Pedido que abre o worker de um card (a etapa diz o que fazer; o card dá o assunto). */
export function promptDoCard(card: CardParaPrompt, etapa: Etapa, projeto: string): string {
  const partes = [
    `Card do Painel do projeto "${projeto}": ${card.titulo}${card.assunto ? ` (do trabalho "${card.assunto}")` : ''}`,
    card.resumo ? `Resumo do card: ${card.resumo}` : '',
    `Etapa: ${etapa.nome}.${etapa.instrucao ? ` ${etapa.instrucao}` : ''}`,
    card.arquivo ? `Arquivo ligado ao card: ${card.arquivo} (leia antes de começar).` : '',
    card.base ? `O trabalho será juntado na branch ${card.base} quando o Paulo aprovar.` : '',
    '',
    '(Você é o worker deste card, aberto pelo Painel do Paulooza. Use a ferramenta meu_card para cuidar do card: ' +
      'ao criar o arquivo .md principal desta etapa, ligue-o ao card (arquivo); ao terminar, deixe no card um resumo de uma ou duas linhas ' +
      '(o que foi feito e o que ficou pendente) e mova o card para Validação. Esse resumo é a memória do trabalho: não grave memória do projeto. ' +
      'Faça commit do que mudou na sua branch, sem push. O Paulo pode falar com você direto por aqui.)'
  ]
  return partes.filter((p, i) => p || i === partes.length - 2).join('\n')
}

/** Aviso ao worker quando juntar o trabalho na base deu conflito. */
export function promptDeConflito(branch: string, base: string, arquivos: string[]): string {
  return (
    `[Painel] Ao juntar a sua branch ${branch} na ${base} deu conflito${arquivos.length ? ` em: ${arquivos.join(', ')}` : ''}. ` +
    `Nada foi juntado. Traga a ${base} para a sua branch (git merge ${base}), resolva os conflitos, faça commit ` +
    'e mova o card de novo para Validação com meu_card (resumo curto do que resolveu).'
  )
}

/** Caminho dentro de uma cópia isolada passa a apontar para a pasta original (depois do merge). */
export function mapearCaminho(caminho: string, copias: { path: string; original: string }[]): string {
  for (const c of copias) if (caminho === c.path || caminho.startsWith(`${c.path}/`)) return c.original + caminho.slice(c.path.length)
  return caminho
}

// ---------- o quadro para a conversa principal ----------

export interface CardResumo {
  id: string
  titulo: string
  etapa?: string
  worker?: string
  resumo?: string
  conflito?: boolean
  /** A spec de onde a task veio. */
  assunto?: string
}

const curta =(s: string, max: number): string => {
  const t = s.replace(/\s+/g, ' ').trim()
  return t.length > max ? `${t.slice(0, max - 1)}…` : t
}

/**
 * Texto curto do Painel que vai junto com a mensagem do Paulo na conversa principal:
 * o estado do quadro e as novidades desde a última mensagem. Nunca o texto inteiro dos workers.
 */
export function resumoDoPainel(colunas: { nome: string; cards: CardResumo[] }[], novidades: string[], maxCards = 40): string {
  let n = 0
  const linhas: string[] = []
  for (const c of colunas) {
    if (!c.cards.length) continue
    linhas.push(`${c.nome}:`)
    for (const k of c.cards) {
      if (n++ >= maxCards) break
      const extra = [k.assunto ? `de "${curta(k.assunto, 60)}"` : '', k.etapa, k.worker ? `worker ${k.worker}` : '', k.conflito ? 'CONFLITO' : '']
        .filter(Boolean)
        .join(', ')
      linhas.push(`  - ${k.id} · ${curta(k.titulo, 80)}${extra ? ` [${extra}]` : ''}${k.resumo ? `: ${curta(k.resumo, 140)}` : ''}`)
    }
  }
  const total = colunas.reduce((s, c) => s + c.cards.length, 0)
  if (total > maxCards) linhas.push(`  (… mais ${total - maxCards} cards; use ver_painel)`)
  const partes = [`[Painel do projeto agora]\n${linhas.join('\n') || '(vazio)'}`]
  if (novidades.length) partes.push(`Novidades desde a sua última mensagem:\n${novidades.map((t) => `- ${t}`).join('\n')}`)
  return `${partes.join('\n')}\n(Contexto do app, não é do Paulo. Os workers atualizam os cards sozinhos; não repita isso ao Paulo sem ele perguntar.)`
}
