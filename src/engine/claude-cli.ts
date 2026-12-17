// O próprio Claude Code (CLI) para o que ele mesmo guarda: plugins, marketplaces e MCPs.
// Cada chamada recebe a pasta de configuração do perfil (CLAUDE_CONFIG_DIR). Regra da etapa 11:
// nada que muda configuração roda contra o ~/.claude do Mac; só a leitura da lista de plugins.
import { execFile } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import type { McpConfig } from './claude-files.ts'

export interface CliPlugin {
  id: string
  version?: string
  scope?: string
  enabled: boolean
  installPath?: string
  mcpServers?: Record<string, McpConfig>
}

export type ClaudeRunner = (args: string[], opts: { configDir: string; cwd?: string; timeout?: number }) => Promise<{ code: number; stdout: string; stderr: string }>

/** Pasta de configuração do Claude Code do Mac (a do Terminal). */
export function macClaudeDir(): string {
  return process.env.PAULOOZA_MAC_CLAUDE_DIR || resolve(homedir(), '.claude')
}

function same(a: string, b: string): boolean {
  const real = (p: string): string => {
    try {
      return realpathSync(p)
    } catch {
      return resolve(p)
    }
  }
  return real(a) === real(b)
}

export function processRunner(claudePath: string, baseEnv: Record<string, string | undefined>): ClaudeRunner {
  return (args, opts) =>
    new Promise((done) => {
      const env: Record<string, string> = {}
      for (const [k, v] of Object.entries(baseEnv)) if (v !== undefined) env[k] = v
      if (opts.configDir) env.CLAUDE_CONFIG_DIR = opts.configDir
      else delete env.CLAUDE_CONFIG_DIR
      execFile(
        claudePath,
        args,
        { env, cwd: opts.cwd, timeout: opts.timeout ?? 120_000, maxBuffer: 16 * 1024 * 1024 },
        (err, stdout, stderr) => {
          const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? ((err as { code: number }).code) : 1) : 0
          done({ code, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') || (err && !stdout ? err.message : '') })
        }
      )
    })
}

export class ClaudeCli {
  private run: ClaudeRunner
  constructor(run: ClaudeRunner) {
    this.run = run
  }

  /** Plugins instalados (sem os embutidos do Claude Code). configDir vazio = o Claude Code do Mac (só leitura). */
  async plugins(configDir: string): Promise<CliPlugin[]> {
    const r = await this.run(['plugin', 'list', '--json'], { configDir, timeout: 60_000 })
    if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || 'Não consegui listar os plugins.')
    const start = r.stdout.indexOf('[')
    const list = JSON.parse(start >= 0 ? r.stdout.slice(start) : r.stdout) as CliPlugin[]
    return list.filter((p) => p && typeof p.id === 'string' && !p.id.endsWith('@builtin'))
  }

  /** Muda configuração: só numa pasta de perfil, nunca no ~/.claude. */
  private async mutate(args: string[], configDir: string, cwd?: string): Promise<string> {
    if (!configDir) throw new Error('Sem pasta de configuração do perfil.')
    if (same(configDir, macClaudeDir())) throw new Error('O Paulooza não altera o Claude Code do Mac (~/.claude).')
    const r = await this.run(args, { configDir, cwd })
    if (r.code !== 0) throw new Error(lastLine(r.stderr || r.stdout) || `O Claude Code recusou: claude ${args.slice(0, 3).join(' ')}`)
    return r.stdout
  }

  addMarketplace(configDir: string, source: string): Promise<string> {
    return this.mutate(['plugin', 'marketplace', 'add', source], configDir)
  }
  updateMarketplace(configDir: string, name: string): Promise<string> {
    return this.mutate(['plugin', 'marketplace', 'update', name], configDir)
  }
  install(configDir: string, id: string): Promise<string> {
    return this.mutate(['plugin', 'install', id, '--scope', 'user'], configDir)
  }
  enable(configDir: string, id: string): Promise<string> {
    return this.mutate(['plugin', 'enable', id], configDir)
  }
  disable(configDir: string, id: string): Promise<string> {
    return this.mutate(['plugin', 'disable', id], configDir)
  }
  uninstall(configDir: string, id: string): Promise<string> {
    return this.mutate(['plugin', 'uninstall', id], configDir)
  }
  /** user: o perfil; local: só numa pasta (fica no .claude.json do perfil); project: o .mcp.json da pasta. */
  addMcp(configDir: string, name: string, cfg: McpConfig, scope: 'user' | 'local' | 'project', cwd?: string): Promise<string> {
    return this.mutate(['mcp', 'add-json', '--scope', scope, name, JSON.stringify(cfg)], configDir, cwd)
  }
  removeMcp(configDir: string, name: string, scope: 'user' | 'local' | 'project', cwd?: string): Promise<string> {
    return this.mutate(['mcp', 'remove', '--scope', scope, name], configDir, cwd)
  }
}

function lastLine(s: string): string {
  return (
    s
      .trim()
      .split('\n')
      .map((l) => l.replace(/\x1b\[[0-9;]*m/g, '').trim())
      .filter(Boolean)
      .pop() ?? ''
  ).slice(0, 300)
}
