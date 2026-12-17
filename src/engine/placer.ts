// O "+" inteligente (SPEC seção 4): uma chamada curta ao Claude, na conta do perfil, decide
// pela primeira mensagem onde a conversa fica, quais pastas ela usa e qual o título.
// As pastas candidatas vêm só das pastas-raiz do perfil, nunca do computador inteiro.
import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { StoredProfile, StoredProject, Store } from './store'
import { fromModelUsage, type UsoPorModelo } from './gasto'
import { collapseHome, expandHome, insideRoots } from './paths'

const MODEL = 'haiku'
const TIMEOUT = 60_000
const MAX_FOLDERS = 400
const SKIP = new Set(['node_modules', 'Library', 'Applications'])

export interface Decision {
  destino: 'existente' | 'novo' | 'conversas'
  projetoId?: string
  nome?: string
  /** Caminhos completos das pastas escolhidas (já existentes ou recém-criadas na raiz). */
  pastas: string[]
  titulo?: string
}

export interface PlacerOptions {
  claudePath?: string
  env: Record<string, string | undefined>
  log: (...args: unknown[]) => void
  /** Pasta onde a chamada curta roda (uma pasta vazia do app). */
  scratchDir: string
  /** Tokens e custo de cada pergunta curta (SPEC seção 17b). */
  onUso?: (configDir: string, modelos: UsoPorModelo) => void
}

const isDir = (p: string): boolean => {
  try {
    return statSync(p).isDirectory()
  } catch {
    return false
  }
}

/**
 * Pastas candidatas: as de primeiro nível de cada raiz e, dentro de pastas que não são
 * repositório, os repositórios git do segundo nível. Nada fora das raízes.
 */
export function listFolders(roots: string[]): string[] {
  const out: string[] = []
  for (const root of roots) {
    const base = expandHome(root)
    let names: string[] = []
    try {
      names = readdirSync(base)
    } catch {
      continue
    }
    for (const name of names.sort((a, b) => a.localeCompare(b))) {
      if (name.startsWith('.') || SKIP.has(name)) continue
      const full = join(base, name)
      if (!isDir(full)) continue
      out.push(full)
      if (existsSync(join(full, '.git'))) continue
      let inner: string[] = []
      try {
        inner = readdirSync(full)
      } catch {
        continue
      }
      for (const sub of inner) {
        if (sub.startsWith('.') || SKIP.has(sub)) continue
        const subFull = join(full, sub)
        if (isDir(subFull) && existsSync(join(subFull, '.git'))) out.push(subFull)
      }
      if (out.length >= MAX_FOLDERS) return out
    }
  }
  return out.slice(0, MAX_FOLDERS)
}

const slug = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)

export function provisionalTitle(text: string): string {
  const one = text.trim().replace(/\s+/g, ' ')
  return one.length > 48 ? `${one.slice(0, 47).trimEnd()}…` : one
}

const cleanTitle = (t: unknown): string | undefined => {
  if (typeof t !== 'string') return undefined
  const s = t.trim().replace(/\s+/g, ' ').replace(/[.。]+$/, '')
  return s ? s.slice(0, 60) : undefined
}

export class Placer {
  constructor(
    private store: Store,
    private opts: PlacerOptions
  ) {}

  /** Uma pergunta curta ao Claude (sem ferramentas, sem sessão salva) e a resposta em texto. */
  private async ask(configDir: string, prompt: string): Promise<string> {
    const env: Record<string, string> = {}
    for (const [k, v] of Object.entries(this.opts.env)) if (v !== undefined) env[k] = v
    if (configDir) env.CLAUDE_CONFIG_DIR = configDir
    else delete env.CLAUDE_CONFIG_DIR
    const abort = new AbortController()
    const timer = setTimeout(() => abort.abort(), TIMEOUT)
    try {
      const { query } = await import('@anthropic-ai/claude-agent-sdk')
      const q = query({
        prompt,
        options: {
          cwd: this.opts.scratchDir,
          model: MODEL,
          maxTurns: 1,
          tools: [],
          persistSession: false,
          settingSources: [],
          strictMcpConfig: true,
          mcpServers: {},
          systemPrompt:
            'Você organiza o trabalho do Paulo no app Paulooza. Responda só com um objeto JSON válido, sem texto antes ou depois, sem markdown.',
          env,
          abortController: abort,
          pathToClaudeCodeExecutable: this.opts.claudePath || undefined,
          stderr: () => {}
        }
      })
      let text = ''
      for await (const m of q) {
        if (m.type === 'result') {
          try {
            this.opts.onUso?.(configDir, fromModelUsage((m as { modelUsage?: unknown }).modelUsage))
          } catch {
            // gasto é informativo
          }
          if (m.subtype === 'success') text = m.result
          else throw new Error(m.subtype)
        }
      }
      return text
    } finally {
      clearTimeout(timer)
    }
  }

  private parse(text: string): Record<string, unknown> | undefined {
    const a = text.indexOf('{')
    const b = text.lastIndexOf('}')
    if (a < 0 || b <= a) return undefined
    try {
      return JSON.parse(text.slice(a, b + 1)) as Record<string, unknown>
    } catch {
      return undefined
    }
  }

  /** Confere as pastas escolhidas contra a lista e cria a pasta nova na primeira raiz. */
  private folders(raw: Record<string, unknown>, candidates: string[], profile: StoredProfile): string[] {
    const byShort = new Map(candidates.map((c) => [collapseHome(c), c]))
    const chosen: string[] = []
    if (Array.isArray(raw.pastas))
      for (const p of raw.pastas) {
        if (typeof p !== 'string') continue
        const full = byShort.get(p.trim()) ?? (candidates.includes(expandHome(p.trim())) ? expandHome(p.trim()) : undefined)
        if (full && !chosen.includes(full)) chosen.push(full)
      }
    const nova = typeof raw.pasta_nova === 'string' ? slug(raw.pasta_nova) : ''
    if (nova && profile.roots[0]) {
      const full = join(expandHome(profile.roots[0]), nova)
      if (insideRoots(full, profile.roots)) {
        try {
          mkdirSync(full, { recursive: true })
          if (!chosen.includes(full)) chosen.push(full)
          this.opts.log(`pasta nova criada: ${full}`)
        } catch (e) {
          this.opts.log('não consegui criar a pasta nova', e)
        }
      }
    }
    return chosen
  }

  private profileHeader(profile: StoredProfile): string {
    return `Perfil: ${profile.name}. Pastas-raiz: ${profile.roots.join(', ') || '(nenhuma)'}.`
  }

  private folderBlock(candidates: string[]): string {
    return candidates.length
      ? `Pastas que existem nas raízes (só estas; copie exatamente):\n${candidates.map(collapseHome).join('\n')}`
      : 'Não há pastas nas raízes.'
  }

  private projectLine(p: StoredProject): string {
    const titles = this.store.state.conversations
      .filter((c) => c.projectId === p.id && !c.archived)
      .slice(-5)
      .map((c) => `"${c.title}"`)
    return (
      `- id: ${p.id} | nome: ${p.name}` +
      (p.pastas.length ? ` | pastas: ${p.pastas.join(', ')}` : '') +
      (titles.length ? ` | conversas: ${titles.join(', ')}` : '')
    )
  }

  /** "+" do perfil: frente existente, frente nova ou Conversas. Nunca falha: na dúvida, Conversas. */
  async decide(profile: StoredProfile, configDir: string, text: string): Promise<Decision> {
    const projects = this.store.state.projects.filter((p) => p.profileId === profile.id && !p.fixed)
    const candidates = listFolders(profile.roots)
    const prompt = `${this.profileHeader(profile)}

Projetos (frentes de trabalho) que já existem:
${projects.length ? projects.map((p) => this.projectLine(p)).join('\n') : '(nenhum)'}

${this.folderBlock(candidates)}

Primeira mensagem do Paulo numa conversa nova:
"""
${text.slice(0, 4000)}
"""

Decida, nesta ordem:
- "destino":
  1. "existente" se a mensagem fala de uma frente da lista (pelo nome, pelo assunto ou por uma das pastas dela), mesmo que seja uma pergunta rápida.
  2. "novo" se o Paulo começa algo que vai continuar além desta resposta: um plano, um projeto pessoal ou de trabalho, código, uma investigação, um card, uma viagem, uma compra grande. Vale mesmo que ele peça só o primeiro passo agora ("por enquanto, só me diga…").
  3. "conversas" só para o que acaba na própria resposta e não tem continuação: uma conta, uma tradução, uma dúvida solta, um lembrete, um "como faço X" genérico.
  Exemplos: "quanto é 15% de 80?" → conversas; "quero organizar minha mudança de apartamento" → novo; "no loja, o retry do PIX falhou" (com projeto que usa a pasta loja) → existente; "como se diz obrigado em italiano?" → conversas.
- "projeto": o id do projeto, só se "existente".
- "nome": só se "novo": nome curto da frente em português, 2 a 5 palavras, sem ponto final (ex.: "Atualizar login Salesforce").
- "pastas": as pastas da lista em que o trabalho vai mexer, só se a mensagem indicar (nome do repositório, serviço, app ou site). Copie da lista. Pode ser vazia. Nunca invente. Vazia se "conversas".
- "pasta_nova": só se o Paulo pedir para começar do zero um projeto de código que ainda não tem pasta: nome curto em minúsculas com hífens. Senão, null.
- "titulo": título curto da conversa, até 6 palavras, em português, sem ponto final.

Formato: {"destino":"novo","projeto":null,"nome":"...","pastas":[],"pasta_nova":null,"titulo":"..."}`

    try {
      const raw = this.parse(await this.ask(configDir, prompt))
      if (!raw) throw new Error('resposta sem JSON')
      const titulo = cleanTitle(raw.titulo)
      const destino = raw.destino
      this.opts.log(`"+" decidiu: ${String(destino)} ${raw.projeto ?? raw.nome ?? ''} pastas=${JSON.stringify(raw.pastas ?? [])}`)
      if (destino === 'existente') {
        const projeto = projects.find((p) => p.id === raw.projeto) ?? projects.find((p) => p.name === raw.projeto)
        if (projeto) return { destino, projetoId: projeto.id, pastas: this.folders(raw, candidates, profile), titulo }
      }
      if (destino === 'novo' || destino === 'existente') {
        const nome = cleanTitle(raw.nome) ?? titulo ?? provisionalTitle(text)
        // Se o nome bate com um projeto que já existe, é ele.
        const same = projects.find((p) => p.name.toLowerCase() === nome.toLowerCase())
        if (same) return { destino: 'existente', projetoId: same.id, pastas: this.folders(raw, candidates, profile), titulo }
        return { destino: 'novo', nome, pastas: this.folders(raw, candidates, profile), titulo }
      }
      return { destino: 'conversas', pastas: [], titulo }
    } catch (e) {
      this.opts.log('o "+" não conseguiu decidir; vai para Conversas', e instanceof Error ? e.message : e)
      return { destino: 'conversas', pastas: [] }
    }
  }

  /** Primeira mensagem de uma conversa criada dentro de um projeto: pastas e título. */
  async forProject(
    profile: StoredProfile,
    configDir: string,
    project: StoredProject,
    text: string
  ): Promise<{ pastas: string[]; titulo?: string }> {
    const candidates = listFolders(profile.roots)
    const prompt = `${this.profileHeader(profile)}

Projeto (frente de trabalho): ${project.name}.
Pastas que o projeto já usa: ${project.pastas.length ? project.pastas.join(', ') : '(nenhuma ainda)'}.

${this.folderBlock(candidates)}

Primeira mensagem do Paulo numa conversa nova deste projeto:
"""
${text.slice(0, 4000)}
"""

Decida:
- "pastas": em quais pastas da lista esta conversa vai trabalhar. Se a mensagem não indicar nenhuma, use as pastas que o projeto já usa (se houver). Copie da lista. Nunca invente. Pode ser vazia.
- "pasta_nova": só se o Paulo pedir para começar do zero um projeto de código que ainda não tem pasta: nome curto em minúsculas com hífens. Senão, null.
- "titulo": título curto da conversa, até 6 palavras, em português, sem ponto final.

Formato: {"pastas":[],"pasta_nova":null,"titulo":"..."}`
    try {
      const raw = this.parse(await this.ask(configDir, prompt))
      if (!raw) throw new Error('resposta sem JSON')
      return { pastas: this.folders(raw, candidates, profile), titulo: cleanTitle(raw.titulo) }
    } catch (e) {
      this.opts.log('não consegui escolher as pastas da conversa', e instanceof Error ? e.message : e)
      return { pastas: project.pastas.map(expandHome).filter(isDir) }
    }
  }

  /**
   * Tasks de uma seção que não segue o formato "- [ ] T1 · título" (SPEC 17b, 2a): o Haiku extrai.
   * Nunca falha: sem resposta, nenhuma task.
   */
  async tasks(configDir: string, secao: string): Promise<{ id: string; titulo: string; detalhe?: string; feita: boolean }[]> {
    try {
      const raw = this.parse(
        await this.ask(
          configDir,
          `Extraia as tarefas desta seção de uma especificação, na ordem, sem inventar nenhuma:\n"""\n${secao.slice(0, 8000)}\n"""\n` +
            'Formato: {"tasks":[{"titulo":"título curto","detalhe":"uma linha ou vazio","feita":false}]}'
        )
      )
      const list = Array.isArray(raw?.tasks) ? (raw.tasks as Record<string, unknown>[]) : []
      return list
        .map((t, i) => ({
          id: `T${i + 1}`,
          titulo: typeof t?.titulo === 'string' ? t.titulo.replace(/\s+/g, ' ').trim().slice(0, 200) : '',
          detalhe: typeof t?.detalhe === 'string' && t.detalhe.trim() ? t.detalhe.trim().slice(0, 500) : undefined,
          feita: t?.feita === true
        }))
        .filter((t) => t.titulo)
        .slice(0, 40)
    } catch (e) {
      this.opts.log('não consegui extrair as tasks', e instanceof Error ? e.message : e)
      return []
    }
  }

  /** Só o título (conversas sem pasta). */
  async title(configDir: string, text: string): Promise<string | undefined> {
    try {
      const raw = this.parse(
        await this.ask(
          configDir,
          `Dê um título curto (até 6 palavras, em português, sem ponto final) para uma conversa que começa com:\n"""\n${text.slice(0, 2000)}\n"""\nFormato: {"titulo":"..."}`
        )
      )
      return cleanTitle(raw?.titulo)
    } catch {
      return undefined
    }
  }
}
