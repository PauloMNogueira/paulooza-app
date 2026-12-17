// Acesso ao MCP oficial da Atlassian (servidor remoto em mcp.atlassian.com), com login OAuth no
// navegador uma única vez. O app nunca pede token, senha ou chave: o SDK do MCP descobre o
// servidor de autorização, registra o Paulooza como cliente (registro dinâmico), abre o login
// com PKCE e troca o código por tokens. Cliente e tokens ficam no Keychain do macOS
// (item "Paulooza · Jira (Atlassian MCP)"), nunca em arquivo. O token renova sozinho.
import { createServer, type Server } from 'node:http'
import { randomBytes } from 'node:crypto'
import { execFile } from 'node:child_process'
import type { OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js'
import type { OAuthClientInformationMixed, OAuthClientMetadata, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { SecretStore } from './keychain.ts'

export const ATLASSIAN_MCP_URL = 'https://mcp.atlassian.com/v1/mcp'
export const KEYCHAIN_SERVICE = 'Paulooza · Jira (Atlassian MCP)'
/** Porta fixa do retorno do login (fica registrada no cliente OAuth do Paulooza). */
export const CALLBACK_PORT = 47615
const LOGIN_TIMEOUT = 10 * 60_000

export interface ToolInfo {
  name: string
  description?: string
  inputSchema?: { type?: string; properties?: Record<string, unknown>; required?: string[] }
}

export interface ToolResult {
  text: string
  isError?: boolean
  raw?: unknown
}

/** O que o app precisa do MCP da Atlassian (o real, ou um falso nos testes e capturas). */
export interface JiraTools {
  listTools(): Promise<ToolInfo[]>
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>
}

/** Precisa entrar de novo (token revogado, refresh vencido): a tela mostra "Conectar Jira". */
export class NeedsLoginError extends Error {
  constructor() {
    super('O acesso ao Jira expirou. Conecte de novo pela tela do perfil Trabalho.')
  }
}

interface Saved {
  client?: OAuthClientInformationMixed
  tokens?: OAuthTokens
}

/** Provedor OAuth do SDK do MCP com os dados no Keychain. */
class KeychainOAuth implements OAuthClientProvider {
  private secret: SecretStore
  private cache: Saved | undefined
  private verifier = ''
  private stateValue = ''
  /** Só durante o login: abrir o navegador é permitido. Fora dele, pedir login vira erro. */
  interactive: ((url: URL) => void) | undefined

  constructor(secret: SecretStore) {
    this.secret = secret
  }

  get redirectUrl(): string {
    return `http://127.0.0.1:${CALLBACK_PORT}/callback`
  }
  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: 'Paulooza',
      redirect_uris: [this.redirectUrl],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none'
    }
  }
  state(): string {
    this.stateValue = randomBytes(16).toString('hex')
    return this.stateValue
  }
  expectedState(): string {
    return this.stateValue
  }
  async load(): Promise<Saved> {
    if (this.cache) return this.cache
    const raw = await this.secret.get()
    try {
      this.cache = raw ? (JSON.parse(raw) as Saved) : {}
    } catch {
      this.cache = {}
    }
    return this.cache
  }
  private async save(patch: Partial<Saved>): Promise<void> {
    const cur = await this.load()
    this.cache = { ...cur, ...patch }
    await this.secret.set(JSON.stringify(this.cache))
  }
  async clientInformation(): Promise<OAuthClientInformationMixed | undefined> {
    return (await this.load()).client
  }
  async saveClientInformation(info: OAuthClientInformationMixed): Promise<void> {
    await this.save({ client: info })
  }
  async tokens(): Promise<OAuthTokens | undefined> {
    return (await this.load()).tokens
  }
  async saveTokens(tokens: OAuthTokens): Promise<void> {
    await this.save({ tokens })
  }
  redirectToAuthorization(url: URL): void {
    if (!this.interactive) throw new NeedsLoginError()
    this.interactive(url)
  }
  saveCodeVerifier(v: string): void {
    this.verifier = v
  }
  codeVerifier(): string {
    if (!this.verifier) throw new Error('Login sem verificador PKCE.')
    return this.verifier
  }
  async invalidateCredentials(scope: 'all' | 'client' | 'tokens' | 'verifier' | 'discovery'): Promise<void> {
    if (scope === 'verifier' || scope === 'discovery') return
    if (scope === 'all') {
      this.cache = {}
      await this.secret.remove()
      return
    }
    await this.save(scope === 'client' ? { client: undefined, tokens: undefined } : { tokens: undefined })
  }
  async clear(): Promise<void> {
    this.cache = {}
    this.verifier = ''
    await this.secret.remove()
  }
}

const openInBrowser = (url: string): void => {
  execFile('/usr/bin/open', [url], () => {})
}

/**
 * Conexão com o MCP da Atlassian: login (uma vez), cliente MCP reaproveitado entre chamadas e
 * reconexão quando cai. Implementa JiraTools.
 */
export class AtlassianMcp implements JiraTools {
  private auth: KeychainOAuth
  private client: Client | undefined
  private connecting: Promise<Client> | undefined
  private callback: Server | undefined
  private tools: ToolInfo[] | undefined
  private log: (...a: unknown[]) => void
  private serverUrl: string
  private openUrl: (url: string) => void

  constructor(secret: SecretStore, opts: { log: (...a: unknown[]) => void; serverUrl?: string; openUrl?: (url: string) => void }) {
    this.auth = new KeychainOAuth(secret)
    this.log = opts.log
    this.serverUrl = opts.serverUrl ?? ATLASSIAN_MCP_URL
    this.openUrl = opts.openUrl ?? openInBrowser
  }

  /** Já tem tokens guardados (não garante que ainda valem). */
  async hasCredentials(): Promise<boolean> {
    return !!(await this.auth.load()).tokens
  }

  /**
   * Abre o login da Atlassian no navegador e espera o retorno em 127.0.0.1. `onLink` recebe o
   * endereço do login (para a tela mostrar se o navegador não abrir). Resolve quando conectar.
   */
  async login(onLink: (url: string) => void, signal: AbortSignal): Promise<void> {
    const { auth } = await import('@modelcontextprotocol/sdk/client/auth.js')
    await this.disconnectClient()
    const code = await new Promise<string>((resolve, reject) => {
      let timer: NodeJS.Timeout | undefined
      const done = (err?: Error, value?: string): void => {
        clearTimeout(timer)
        this.callback?.close()
        this.callback = undefined
        this.auth.interactive = undefined
        if (err) reject(err)
        else resolve(value!)
      }
      signal.addEventListener('abort', () => done(new Error('Login cancelado.')), { once: true })
      timer = setTimeout(() => done(new Error('O login não voltou em 10 minutos. Tente de novo.')), LOGIN_TIMEOUT)
      const server = createServer((req, res) => {
        const url = new URL(req.url ?? '/', `http://127.0.0.1:${CALLBACK_PORT}`)
        if (url.pathname !== '/callback') {
          res.writeHead(404).end()
          return
        }
        const page = (title: string, body: string): void => {
          res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          res.end(
            `<!doctype html><meta charset="utf-8"><title>Paulooza</title><body style="font:15px -apple-system,system-ui;margin:15vh auto;max-width:440px;color:#222"><h2>${title}</h2><p>${body}</p></body>`
          )
        }
        const err = url.searchParams.get('error')
        if (err) {
          page('O Jira não foi conectado', 'Volte ao Paulooza e tente de novo.')
          return done(new Error(url.searchParams.get('error_description') || `Login recusado (${err}).`))
        }
        if (url.searchParams.get('state') !== this.auth.expectedState()) {
          page('Retorno inválido', 'Este retorno não é do login que o Paulooza abriu. Tente de novo pelo app.')
          return
        }
        const c = url.searchParams.get('code')
        if (!c) {
          page('Retorno sem código', 'Tente de novo pelo app.')
          return
        }
        page('Jira conectado', 'Pode fechar esta aba e voltar ao Paulooza.')
        done(undefined, c)
      })
      this.callback = server
      server.on('error', (e: NodeJS.ErrnoException) =>
        done(new Error(e.code === 'EADDRINUSE' ? `A porta ${CALLBACK_PORT} do retorno do login está ocupada. Feche o que estiver usando e tente de novo.` : e.message))
      )
      server.listen(CALLBACK_PORT, '127.0.0.1', () => {
        this.auth.interactive = (u) => {
          onLink(u.toString())
          this.openUrl(u.toString())
        }
        auth(this.auth, { serverUrl: this.serverUrl })
          .then((r) => {
            if (r === 'AUTHORIZED') done(undefined, '') // já tinha tokens válidos
          })
          .catch((e: unknown) => done(this.translate(e)))
      })
    })
    if (code) {
      let r: string
      try {
        r = await auth(this.auth, { serverUrl: this.serverUrl, authorizationCode: code })
      } catch (e) {
        throw this.translate(e)
      }
      if (r !== 'AUTHORIZED') throw new Error('O Jira não autorizou o Paulooza.')
    }
    await this.connect()
  }

  /** Desconecta: apaga cliente e tokens do Keychain. */
  async logout(): Promise<void> {
    await this.disconnectClient()
    await this.auth.clear()
  }

  private async disconnectClient(): Promise<void> {
    const c = this.client
    this.client = undefined
    this.connecting = undefined
    this.tools = undefined
    await c?.close().catch(() => {})
  }

  private connect(): Promise<Client> {
    if (this.client) return Promise.resolve(this.client)
    this.connecting ??= (async () => {
      const { Client } = await import('@modelcontextprotocol/sdk/client/index.js')
      const { StreamableHTTPClientTransport } = await import('@modelcontextprotocol/sdk/client/streamableHttp.js')
      const client = new Client({ name: 'Paulooza', version: '1.0.0' })
      const transport = new StreamableHTTPClientTransport(new URL(this.serverUrl), { authProvider: this.auth })
      client.onclose = () => {
        if (this.client === client) this.client = undefined
      }
      try {
        await client.connect(transport)
      } catch (e) {
        await client.close().catch(() => {})
        throw this.translate(e)
      }
      this.client = client
      return client
    })().finally(() => {
      this.connecting = undefined
    })
    return this.connecting
  }

  private translate(e: unknown): Error {
    if (e instanceof NeedsLoginError) return e
    const msg = e instanceof Error ? e.message : String(e)
    if (/unauthorized|invalid_grant|401|expirou/i.test(msg) || (e as { name?: string })?.name === 'UnauthorizedError') return new NeedsLoginError()
    if (/fetch failed|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|network/i.test(msg))
      return new Error('Sem conexão com o Jira (mcp.atlassian.com). Confira a internet e tente de novo.')
    return e instanceof Error ? e : new Error(msg)
  }

  async listTools(): Promise<ToolInfo[]> {
    if (this.tools) return this.tools
    const c = await this.connect()
    try {
      const r = await c.listTools()
      this.tools = r.tools as ToolInfo[]
      return this.tools
    } catch (e) {
      await this.disconnectClient()
      throw this.translate(e)
    }
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<ToolResult> {
    for (let attempt = 0; ; attempt++) {
      const c = await this.connect()
      try {
        const r = (await c.callTool({ name, arguments: args })) as { content?: { type: string; text?: string }[]; isError?: boolean; structuredContent?: unknown }
        const text = (r.content ?? []).filter((x) => x.type === 'text').map((x) => x.text ?? '').join('\n')
        return { text, isError: !!r.isError, raw: r.structuredContent }
      } catch (e) {
        await this.disconnectClient()
        const err = this.translate(e)
        // Sessão caiu do lado da Atlassian: uma nova tentativa com conexão nova.
        if (attempt === 0 && !(err instanceof NeedsLoginError) && /session|404|closed/i.test(err.message)) continue
        this.log('[jira] ferramenta falhou', name, err.message)
        throw err
      }
    }
  }

  async close(): Promise<void> {
    this.callback?.close()
    await this.disconnectClient()
  }
}
