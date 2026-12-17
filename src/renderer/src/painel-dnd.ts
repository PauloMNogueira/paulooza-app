// Arrastar tarefas no Painel do projeto (SPEC seção 14): para onde o card vai e como o quadro
// fica enquanto o motor confirma. Regras puras, sem React, para testar.
// Posição = entre as TAREFAS da coluna (0 = a primeira); os cards de worker ficam sempre no topo.

export type ColunaId = 'afazer' | 'fazendo' | 'validacao' | 'pronto'

interface CardLike {
  id: string
  tipo: 'tarefa' | 'worker'
}
interface ColunaLike<C extends CardLike> {
  id: ColunaId
  cards: C[]
}

/** Id do alvo "coluna" (soltar no espaço vazio da coluna). */
export const colTarget = (id: ColunaId): string => `col:${id}`

/**
 * Destino de uma tarefa arrastada (`ativo`) solta sobre `alvo` (outra tarefa, um worker ou a coluna).
 * Devolve undefined quando nada muda.
 */
export function destinoDoArraste<C extends CardLike>(
  colunas: ColunaLike<C>[],
  ativo: string,
  alvo: string
): { coluna: ColunaId; posicao: number } | undefined {
  const origem = colunas.find((c) => c.cards.some((k) => k.id === ativo && k.tipo === 'tarefa'))
  if (!origem || alvo === ativo) return undefined
  const tarefas = (c: ColunaLike<C>): string[] => c.cards.filter((k) => k.tipo === 'tarefa').map((k) => k.id)
  const atual = { coluna: origem.id, posicao: tarefas(origem).indexOf(ativo) }

  let destino: { coluna: ColunaId; posicao: number } | undefined
  const col = colunas.find((c) => colTarget(c.id) === alvo)
  if (col) {
    // Espaço vazio da coluna: vai para o fim (na mesma coluna, fica onde está).
    destino = col.id === origem.id ? atual : { coluna: col.id, posicao: tarefas(col).length }
  } else {
    const dona = colunas.find((c) => c.cards.some((k) => k.id === alvo))
    if (!dona) return undefined
    const card = dona.cards.find((k) => k.id === alvo)!
    // Sobre um worker: topo das tarefas. Sobre uma tarefa: o lugar dela.
    destino = { coluna: dona.id, posicao: card.tipo === 'worker' ? 0 : tarefas(dona).indexOf(alvo) }
  }
  return destino.coluna === atual.coluna && destino.posicao === atual.posicao ? undefined : destino
}

/** Quadro como fica com a tarefa já no destino (para a tela não esperar o motor). */
export function aplicarMovimento<C extends CardLike, K extends ColunaLike<C>>(colunas: K[], ativo: string, coluna: ColunaId, posicao: number): K[] {
  const card = colunas.flatMap((c) => c.cards).find((k) => k.id === ativo)
  if (!card) return colunas
  return colunas.map((c) => {
    const cards = c.cards.filter((k) => k.id !== ativo)
    if (c.id !== coluna) return { ...c, cards }
    const workers = cards.filter((k) => k.tipo === 'worker')
    const tarefas = cards.filter((k) => k.tipo === 'tarefa')
    tarefas.splice(Math.max(0, Math.min(posicao, tarefas.length)), 0, card)
    return { ...c, cards: [...workers, ...tarefas] }
  })
}
