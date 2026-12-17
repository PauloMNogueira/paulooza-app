// Agentes nomeados para os workers (SPEC seção 14): os arquivos .md de agentes do Claude Code
// (frontmatter com name, description, tools, model; o corpo é o prompt). Procura, nesta ordem:
// a pasta do projeto (.claude/agents), a pasta de configuração do perfil e os plugins ativos dele.
// A pasta do Mac (~/.claude) só entra quando o perfil usa a conta do Mac (etapa 11: cada perfil
// tem os seus agentes, importados ou criados na tela Claude). O primeiro nome encontrado vale.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export interface AgentInfo {
  name: string
  description: string
  prompt: string
  tools?: string[]
  model?: string
  /** De onde veio (para mostrar). */
  origem: 'projeto' | 'perfil' | 'plugin' | 'mac'
}

/** Lê o frontmatter simples de um agente (chave: valor, listas com "- item" ou "[a, b]"). */
export function parseAgent(text: string): Omit<AgentInfo, 'origem'> | undefined {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text)
  if (!m) return undefined
  const fields: Record<string, string | string[]> = {}
  let listKey: string | undefined
  for (const raw of m[1].split(/\r?\n/)) {
    const item = /^\s+-\s+(.*)$/.exec(raw)
    if (item && listKey) {
      ;(fields[listKey] as string[]).push(unquote(item[1]))
      continue
    }
    const kv = /^([A-Za-z_][\w-]*):\s*(.*)$/.exec(raw)
    if (!kv) continue
    const [, key, value] = kv
    if (!value.trim()) {
      fields[key] = []
      listKey = key
    } else {
      listKey = undefined
      const v = value.trim()
      fields[key] = v.startsWith('[') && v.endsWith(']') ? v.slice(1, -1).split(',').map((x) => unquote(x.trim())).filter(Boolean) : unquote(v)
    }
  }
  const name = typeof fields.name === 'string' ? fields.name.trim() : ''
  if (!name) return undefined
  const list = (v: string | string[] | undefined): string[] | undefined => {
    if (v === undefined) return undefined
    const arr = Array.isArray(v) ? v : v.split(',').map((x) => x.trim())
    const clean = arr.filter(Boolean)
    return clean.length ? clean : undefined
  }
  const model = typeof fields.model === 'string' && fields.model !== 'inherit' ? fields.model : undefined
  return {
    name,
    description: typeof fields.description === 'string' ? fields.description : '',
    prompt: m[2].trim(),
    tools: list(fields.tools),
    model
  }
}

function unquote(s: string): string {
  const t = s.trim()
  return (t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'")) ? t.slice(1, -1) : t
}

/** Agentes disponíveis para uma conversa. */
export function listAgents(dirs: { projeto?: string[]; perfil?: string; plugins?: string[]; mac?: string | null }): AgentInfo[] {
  const out = new Map<string, AgentInfo>()
  const scan = (dir: string | undefined, origem: AgentInfo['origem']): void => {
    if (!dir || !existsSync(dir)) return
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith('.md')) continue
      try {
        const a = parseAgent(readFileSync(join(dir, f), 'utf8'))
        if (a && !out.has(a.name.toLowerCase())) out.set(a.name.toLowerCase(), { ...a, origem })
      } catch {
        /* arquivo ilegível: pula */
      }
    }
  }
  for (const p of dirs.projeto ?? []) scan(join(p, '.claude', 'agents'), 'projeto')
  scan(dirs.perfil ? join(dirs.perfil, 'agents') : undefined, 'perfil')
  for (const p of dirs.plugins ?? []) scan(join(p, 'agents'), 'plugin')
  if (dirs.mac !== null) scan(dirs.mac ?? join(homedir(), '.claude', 'agents'), 'mac')
  return [...out.values()]
}

/** Acha o agente pelo nome (sem diferenciar maiúsculas). */
export function findAgent(list: AgentInfo[], name: string): AgentInfo | undefined {
  const n = name.trim().toLowerCase()
  return list.find((a) => a.name.toLowerCase() === n)
}
