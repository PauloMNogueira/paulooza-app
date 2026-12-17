import { homedir } from 'node:os'
import { join, relative, resolve, isAbsolute } from 'node:path'

export function expandHome(p: string): string {
  return p === '~' || p.startsWith('~/') ? join(homedir(), p.slice(1)) : p
}

/** ~/projetos/x em vez de /Users/fulano/projetos/x (só para mostrar). */
export function collapseHome(p: string): string {
  const h = homedir()
  return p === h ? '~' : p.startsWith(`${h}/`) ? `~${p.slice(h.length)}` : p
}

/** A pasta fica dentro de uma das raízes (ou é a própria raiz)? */
export function insideRoots(path: string, roots: string[]): boolean {
  const target = resolve(expandHome(path))
  return roots.some((r) => {
    const rel = relative(resolve(expandHome(r)), target)
    return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
  })
}
