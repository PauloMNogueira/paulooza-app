// Resumo de uma linha para cada chamada de ferramenta ("Leu src/x.ts", "Rodou npm test")
// e o texto do pedido de permissão. Tudo em português.
import { relative, isAbsolute } from 'node:path'
import { APP_TOOL_PREFIX, summarizeAppTool } from './app-tools'

type Input = Record<string, unknown>

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

function short(s: string, max = 90): string {
  const one = s.replace(/\s+/g, ' ').trim()
  return one.length > max ? `${one.slice(0, max - 1)}…` : one
}

export function relPath(p: string, cwd: string): string {
  if (!p) return ''
  if (!isAbsolute(p)) return p
  const r = relative(cwd, p)
  return r && !r.startsWith('..') ? r : p.replace(process.env.HOME ?? '\u0000', '~')
}

/** Linha de resumo para a conversa. */
export function summarizeTool(name: string, input: Input, cwd: string): string {
  const path = relPath(str(input.file_path) || str(input.notebook_path) || str(input.path), cwd)
  switch (name) {
    case 'Read':
      return `Leu ${path}`
    case 'Write':
      return `Criou ${path}`
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return `Editou ${path}`
    case 'Bash':
      return `Rodou ${short(str(input.command), 80)}`
    case 'BashOutput':
      return 'Leu a saída de um comando'
    case 'KillShell':
    case 'KillBash':
      return 'Parou um comando'
    case 'Grep':
      return `Buscou "${short(str(input.pattern), 50)}"${path ? ` em ${path}` : ''}`
    case 'Glob':
      return `Procurou arquivos ${short(str(input.pattern), 60)}`
    case 'LS':
      return `Listou ${path || 'a pasta'}`
    case 'WebFetch':
      return `Abriu ${short(str(input.url), 70)}`
    case 'WebSearch':
      return `Pesquisou "${short(str(input.query), 60)}"`
    case 'Task':
    case 'Agent':
      return `Abriu um agente: ${short(str(input.description) || str(input.subagent_type), 60)}`
    case 'TodoWrite':
      return 'Atualizou a lista de tarefas'
    case 'Skill':
      return `Usou a skill ${str(input.skill) || str(input.command)}`
    case 'ToolSearch':
      return 'Carregou ferramentas'
    case 'ExitPlanMode':
      return 'Apresentou um plano'
    case 'AskUserQuestion':
      return 'Fez uma pergunta'
    default:
      if (name.startsWith(APP_TOOL_PREFIX)) {
        const app = summarizeAppTool(name.slice(APP_TOOL_PREFIX.length), input)
        if (app) return app
      }
      if (name.startsWith('mcp__')) {
        const [, server, tool] = name.split('__')
        return `Usou ${tool ?? name} (${server})`
      }
      return `Usou ${name}`
  }
}

/** Entrada da ferramenta para o detalhe expandido. */
export function toolInputText(name: string, input: Input): string {
  if (name === 'Bash') return str(input.command)
  if (name === 'Edit' && typeof input.old_string === 'string') {
    return `${str(input.file_path)}\n\n- ${short(str(input.old_string), 400)}\n+ ${short(str(input.new_string), 400)}`
  }
  if (name === 'Write') return `${str(input.file_path)}\n\n${str(input.content).slice(0, 2000)}`
  try {
    return JSON.stringify(input, null, 2)
  } catch {
    return String(input)
  }
}

/** O que o Claude quer fazer, para o pedido de permissão. */
export function permissionTitle(name: string, input: Input, cwd: string): { text: string; detail?: string } {
  switch (name) {
    case 'Bash':
      return { text: 'Rodar um comando', detail: str(input.command) }
    case 'Write':
      return { text: 'Criar um arquivo', detail: relPath(str(input.file_path), cwd) }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
      return { text: 'Editar um arquivo', detail: relPath(str(input.file_path) || str(input.notebook_path), cwd) }
    case 'Read':
      return { text: 'Ler um arquivo', detail: relPath(str(input.file_path), cwd) }
    case 'WebFetch':
      return { text: 'Abrir uma página', detail: str(input.url) }
    case 'WebSearch':
      return { text: 'Pesquisar na web', detail: str(input.query) }
    default:
      return { text: summarizeTool(name, input, cwd), detail: toolInputText(name, input).slice(0, 600) }
  }
}

/** Saída de uma ferramenta (conteúdo do tool_result) como texto. */
export function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (Array.isArray(content))
    return content
      .map((b) => (b && typeof b === 'object' && 'text' in b ? String((b as { text: unknown }).text) : b && typeof b === 'object' && (b as { type?: string }).type === 'image' ? '[imagem]' : ''))
      .join('\n')
  return ''
}
