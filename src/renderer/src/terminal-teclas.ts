// Teclas do terminal que o xterm.js não manda ao shell sozinho (SPEC seção 12).
// Função pura, sem DOM nem Electron, para poder testar.

export type TeclaEvento = {
  type: string
  key: string
  metaKey: boolean
  ctrlKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/** Bytes que o shell deve receber para a tecla, ou `undefined` se o xterm trata normalmente. */
export function teclaParaShell(e: TeclaEvento): string | undefined {
  // ⌘R abre a busca no histórico (^R, 0x12), como Ctrl+R no shell.
  if (e.type === 'keydown' && e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'r') return '\x12'
  return undefined
}
