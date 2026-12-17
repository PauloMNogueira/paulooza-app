// Painel automático e comandos rápidos (SPEC 17b, item 4). Regras puras, sem o resto do motor:
//   - comandos da caixa de texto (/painel, /card, /mover, /aprovar, /nota, /ajuda), executados
//     pelo motor sem modelo;
//   - achar um card pelo id ou pelo título;
//   - para onde um card vai a partir de um fato (worker começou, terminou, commit, PR).
import { parseColuna, type Coluna, type Tarefa } from './painel.ts'

export type Comando =
  | { tipo: 'ajuda' }
  | { tipo: 'painel' }
  | { tipo: 'card'; titulo: string }
  | { tipo: 'mover'; ref: string; coluna: Coluna }
  | { tipo: 'aprovar'; ref: string }
  | { tipo: 'nota'; texto: string }
  | { tipo: 'erro'; mensagem: string }

export const AJUDA_COMANDOS = [
  '/painel: mostra o quadro.',
  '/card <título>: cria um card em A fazer.',
  '/mover <card> para <coluna>: muda o card de coluna (A fazer, Fazendo, Validação, Pronto).',
  '/aprovar <card>: aprova (Validação → Pronto, junta o trabalho e passa para a próxima etapa).',
  '/nota <texto>: acrescenta uma linha às notas do Painel.',
  'O <card> é o começo do id ou parte do título. Estes comandos o app executa sozinho, sem gastar modelo.'
].join('\n')

const norm = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()

const NOMES = ['ajuda', 'painel', 'card', 'mover', 'aprovar', 'nota']

/**
 * Lê a mensagem como comando. `undefined` = não é um comando do app (segue para o Claude;
 * ex.: `/code-review` e outras skills continuam funcionando).
 */
export function lerComando(texto: string): Comando | undefined {
  const m = /^\/([a-zçãé]+)(?:\s+([\s\S]*))?$/i.exec(texto.trim())
  if (!m) return undefined
  const nome = norm(m[1])
  if (!NOMES.includes(nome)) return undefined
  const resto = (m[2] ?? '').replace(/\s+/g, ' ').trim()
  switch (nome) {
    case 'ajuda':
      return { tipo: 'ajuda' }
    case 'painel':
      return { tipo: 'painel' }
    case 'card':
      return resto ? { tipo: 'card', titulo: resto } : { tipo: 'erro', mensagem: 'Diga o título: /card <título>.' }
    case 'nota':
      return resto ? { tipo: 'nota', texto: resto } : { tipo: 'erro', mensagem: 'Escreva a nota: /nota <texto>.' }
    case 'aprovar':
      return resto ? { tipo: 'aprovar', ref: resto } : { tipo: 'erro', mensagem: 'Diga o card: /aprovar <card>.' }
    default:
      return lerMover(resto)
  }
}

const USO_MOVER: Comando = { tipo: 'erro', mensagem: 'Use: /mover <card> para <coluna> (A fazer, Fazendo, Validação ou Pronto).' }

function lerMover(resto: string): Comando {
  if (!resto) return USO_MOVER
  const tentar = (ref: string, col: string): Comando | undefined => {
    if (!ref.trim() || !col.trim()) return undefined
    try {
      return { tipo: 'mover', ref: ref.trim(), coluna: parseColuna(col) }
    } catch {
      return undefined
    }
  }
  const para = / para /i.exec(resto)
  if (para) return tentar(resto.slice(0, para.index), resto.slice(para.index + para[0].length)) ?? USO_MOVER
  const palavras = resto.split(' ')
  // A coluna é o fim da frase: duas palavras ("a fazer") ou uma.
  return (palavras.length > 2 ? tentar(palavras.slice(0, -2).join(' '), palavras.slice(-2).join(' ')) : undefined) ??
    tentar(palavras.slice(0, -1).join(' '), palavras[palavras.length - 1]) ??
    USO_MOVER
}

/** Card pelo começo do id (mínimo 3 caracteres) ou por parte do título (sem acento nem maiúscula). */
export function acharCard(tarefas: Tarefa[], ref: string): { tarefa: Tarefa } | { erro: string } {
  const r = ref.trim()
  if (!r) return { erro: 'Diga qual card.' }
  const porId = r.length >= 3 ? tarefas.filter((t) => t.id.startsWith(r)) : []
  if (porId.length === 1) return { tarefa: porId[0] }
  const n = norm(r)
  const porTitulo = tarefas.filter((t) => norm(t.titulo).includes(n))
  const exato = porTitulo.filter((t) => norm(t.titulo) === n)
  const lista = porId.length ? porId : exato.length === 1 ? exato : porTitulo
  if (lista.length === 1) return { tarefa: lista[0] }
  if (!lista.length) return { erro: `Não achei card com "${r}". Use /painel para ver os cards.` }
  return { erro: `Mais de um card combina com "${r}": ${lista.slice(0, 5).map((t) => `${t.id.slice(0, 8)} · ${t.titulo}`).join('; ')}. Use o id.` }
}

// ---------- fatos que movem o card ----------

export type Fato = 'comecou' | 'terminou' | 'commit' | 'pr'

/**
 * Para onde o card vai a partir de um fato do worker ligado a ele (`undefined` = fica onde está):
 *   começou a trabalhar (o card estava em A fazer ou Validação, ex.: o Paulo respondeu ao worker) → Fazendo;
 *   terminou, fez commit ou abriu PR (o card estava em Fazendo) → Validação.
 * Pronto é só do Paulo (aprovar).
 */
export function colunaPorFato(fato: Fato, atual: Coluna): Coluna | undefined {
  if (fato === 'comecou') return atual === 'afazer' || atual === 'validacao' ? 'fazendo' : undefined
  return atual === 'fazendo' ? 'validacao' : undefined
}

/** Linha curta de fatos para o resumo/novidade do card: "2 commits · PR #12". */
export function fatosDoCard(f: { commits?: number; pr?: { numero: number; url?: string } }): string {
  const partes: string[] = []
  if (f.commits) partes.push(`${f.commits} ${f.commits === 1 ? 'commit' : 'commits'}`)
  if (f.pr) partes.push(`PR #${f.pr.numero}`)
  return partes.join(' · ')
}

/** Tira do resumo o sufixo de fatos de uma leitura anterior e põe o novo ("… [2 commits · PR #12]"). */
export function comFatos(resumo: string | undefined, fatos: string): string | undefined {
  const base = (resumo ?? '').replace(/\s*\[(?:\d+ commits?|PR #\d+)[^\]]*\]\s*$/, '').trim()
  if (!fatos) return base || undefined
  return `${base}${base ? ' ' : ''}[${fatos}]`
}
