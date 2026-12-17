// O mesmo acesso ao Jira para as conversas e workers do perfil Trabalho: o motor expõe um
// servidor MCP local (em 127.0.0.1, com o token do app) que repassa as ferramentas do MCP da
// Atlassian. O Claude Code nunca vê o token OAuth; quem renova é o motor.
//   Nas conversas, as ferramentas aparecem como mcp__atlassian__<ferramenta>.
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { JiraTools } from './jira-mcp.ts'

export const JIRA_SERVER = 'atlassian'
export const JIRA_TOOL_PREFIX = `mcp__${JIRA_SERVER}__`

/**
 * Ferramentas de leitura rodam sem pedir permissão (como Read/Grep); criar, editar, comentar e
 * mover cards continuam pedindo.
 */
export function isJiraReadTool(toolName: string): boolean {
  if (!toolName.startsWith(JIRA_TOOL_PREFIX)) return false
  const t = toolName.slice(JIRA_TOOL_PREFIX.length)
  return /^(get|search|lookup|fetch|list)[A-Z]?/.test(t) || ['atlassianUserInfo', 'getAccessibleAtlassianResources', 'search', 'fetch'].includes(t)
}

/** Atende uma requisição MCP (modo sem sessão: um servidor por requisição). */
export async function handleJiraMcp(req: IncomingMessage, res: ServerResponse, tools: JiraTools, body: unknown): Promise<void> {
  if (req.method !== 'POST') {
    res.writeHead(405, { allow: 'POST' }).end()
    return
  }
  const { Server } = await import('@modelcontextprotocol/sdk/server/index.js')
  const { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js')
  const { ListToolsRequestSchema, CallToolRequestSchema } = await import('@modelcontextprotocol/sdk/types.js')
  const server = new Server(
    { name: 'paulooza-atlassian', version: '1.0.0' },
    {
      capabilities: { tools: {} },
      instructions:
        'Jira do Paulo pelo MCP oficial da Atlassian (conectado no perfil Trabalho do Paulooza). Ler cards roda direto; ' +
        'criar, editar, comentar ou mover cards pede permissão ao Paulo. Nunca mexa em card sem ele pedir.'
    }
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: (await tools.listTools()) as never }))
  server.setRequestHandler(CallToolRequestSchema, async (r) => {
    try {
      const out = await tools.callTool(r.params.name, (r.params.arguments ?? {}) as Record<string, unknown>)
      return { content: [{ type: 'text', text: out.text }], isError: out.isError }
    } catch (e) {
      return { content: [{ type: 'text', text: e instanceof Error ? e.message : String(e) }], isError: true }
    }
  })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  res.on('close', () => {
    void transport.close()
    void server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(req, res, body)
}
