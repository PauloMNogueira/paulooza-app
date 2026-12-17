// Memória do projeto (SPEC seção 6): <dados>/memoria/<projeto>.md, nunca dentro do repositório.
// "Pronto, acabamos" pede ao Claude, na própria sessão da conversa, um resumo curto (feito,
// decisões, pendentes) e acrescenta com data. Toda conversa nova do projeto começa lendo esse
// arquivo (vai no prompt de sistema).
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fromModelUsage, type UsoPorModelo } from './gasto'

const TIMEOUT = 150_000
/** Quanto da memória vai no prompt de sistema (o fim, que é o mais recente). */
const MAX_IN_PROMPT = 16_000

export function memoryPath(dataDir: string, projectId: string): string {
  return join(dataDir, 'memoria', `${projectId}.md`)
}

export function readMemory(dataDir: string, projectId: string): string {
  const file = memoryPath(dataDir, projectId)
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

/** A memória para o prompt de sistema: o arquivo inteiro, ou só o fim se for grande. */
export function memoryForPrompt(dataDir: string, projectId: string): string {
  const text = readMemory(dataDir, projectId).trim()
  if (text.length <= MAX_IN_PROMPT) return text
  const tail = text.slice(-MAX_IN_PROMPT)
  const cut = tail.indexOf('\n## ')
  return `(… entradas mais antigas em ${memoryPath(dataDir, projectId)})\n${cut >= 0 ? tail.slice(cut + 1) : tail}`
}

const today = (d = new Date()): string =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`

export function appendMemory(dataDir: string, projectId: string, projectName: string, title: string, summary: string): void {
  const file = memoryPath(dataDir, projectId)
  mkdirSync(join(dataDir, 'memoria'), { recursive: true })
  const head = existsSync(file) ? '' : `# Memória: ${projectName}\n\nEscrita pelo Paulooza a cada "Pronto, acabamos".\n\n`
  appendFileSync(file, `${head}## ${today()} · ${title}\n\n${summary.trim()}\n\n`)
}

const PROMPT = `O Paulo disse "Pronto, acabamos": esta conversa vai ser encerrada e arquivada.
Escreva a memória dela para as próximas conversas deste projeto, em português, em markdown curto
(no máximo 15 linhas), exatamente com estas três partes:

**Feito:** o que foi feito (cite branches, PRs, arquivos e comandos que importam).
**Decisões:** o que foi decidido e por quê.
**Pendentes:** o que ficou para depois ("nada" se não houver).

Não use ferramentas. Responda só com o texto da memória, sem título.`

export interface SummarizeOptions {
  sessionId: string
  cwd: string
  configDir?: string
  env: Record<string, string | undefined>
  claudePath?: string
  extraDirs?: string[]
  /** modelUsage da chamada (acumulado: a cópia da sessão já traz os turnos anteriores). */
  onUso?: (modelos: UsoPorModelo) => void
}

/** Pede o resumo ao Claude na sessão da conversa (numa cópia da sessão, sem ferramentas). */
export async function summarize(o: SummarizeOptions): Promise<string> {
  const env: Record<string, string> = {}
  for (const [k, v] of Object.entries(o.env)) if (v !== undefined) env[k] = v
  if (o.configDir) env.CLAUDE_CONFIG_DIR = o.configDir
  else delete env.CLAUDE_CONFIG_DIR
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT)
  try {
    const { query } = await import('@anthropic-ai/claude-agent-sdk')
    const q = query({
      prompt: PROMPT,
      options: {
        cwd: o.cwd,
        resume: o.sessionId,
        forkSession: true,
        persistSession: false,
        maxTurns: 1,
        permissionMode: 'default',
        canUseTool: async () => ({ behavior: 'deny', message: 'Só o texto da memória, sem ferramentas.' }),
        settingSources: [],
        strictMcpConfig: true,
        mcpServers: {},
        additionalDirectories: o.extraDirs?.length ? o.extraDirs : undefined,
        env,
        abortController: abort,
        pathToClaudeCodeExecutable: o.claudePath || undefined,
        stderr: () => {}
      }
    })
    let text = ''
    for await (const m of q) {
      if (m.type === 'assistant' && !m.parent_tool_use_id) {
        for (const b of m.message.content as unknown as Array<{ type: string; text?: string }>)
          if (b.type === 'text' && b.text) text = b.text
      }
      if (m.type === 'result') {
        try {
          o.onUso?.(fromModelUsage((m as { modelUsage?: unknown }).modelUsage))
        } catch {
          // gasto é informativo
        }
        if (m.subtype === 'success' && m.result) text = m.result
      }
    }
    if (!text.trim()) throw new Error('o Claude não devolveu o resumo')
    return text.trim()
  } finally {
    clearTimeout(timer)
  }
}
