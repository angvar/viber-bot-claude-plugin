/**
 * Minimal MCP server over stdio (newline-delimited JSON-RPC 2.0), covering
 * what this connector needs: initialize, ping, tools/list and tools/call.
 * Spec: https://modelcontextprotocol.io/specification
 */

import { validate, type ObjectSchema } from './schema.js'

export interface TextContent {
  type: 'text'
  text: string
}

export interface CallToolResult {
  content: TextContent[]
  isError?: boolean
}

export interface ToolAnnotations {
  title: string
  readOnlyHint: boolean
  destructiveHint?: boolean
  idempotentHint?: boolean
  openWorldHint?: boolean
}

export interface ToolDef {
  name: string
  title: string
  description: string
  inputSchema: ObjectSchema
  annotations: ToolAnnotations
  handler: (args: any) => Promise<CallToolResult>
}

export interface ServerInfo {
  name: string
  title: string
  version: string
}

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']

type Id = string | number

export class StdioMcpServer {
  private buffer = ''
  private readonly tools = new Map<string, ToolDef>()

  constructor(
    private readonly info: ServerInfo,
    private readonly instructions: string,
    tools: ToolDef[],
    private readonly log: (msg: string) => void,
  ) {
    for (const t of tools) this.tools.set(t.name, t)
  }

  start(input: NodeJS.ReadableStream = process.stdin, output: NodeJS.WritableStream = process.stdout): void {
    const send = (msg: unknown) => output.write(`${JSON.stringify(msg)}\n`)
    input.setEncoding('utf8')
    input.on('data', (chunk: string) => {
      this.buffer += chunk
      let nl: number
      while ((nl = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, nl).replace(/\r$/, '')
        this.buffer = this.buffer.slice(nl + 1)
        if (line.trim()) void this.handleLine(line, send)
      }
    })
  }

  private async handleLine(line: string, send: (msg: unknown) => void): Promise<void> {
    let msg: any
    try {
      msg = JSON.parse(line)
    } catch {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return send({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid request' } })
    }
    if (typeof msg.method !== 'string') return // a response to us; we never send requests
    const isRequest = msg.id !== undefined && msg.id !== null
    if (!isRequest) return // notifications (initialized, cancelled, ...) need no reply
    const id: Id = msg.id
    try {
      const result = await this.dispatch(msg.method, msg.params ?? {})
      send({ jsonrpc: '2.0', id, result })
    } catch (err) {
      if (err instanceof RpcError) return send({ jsonrpc: '2.0', id, error: { code: err.code, message: err.message } })
      this.log(`internal error in ${msg.method}: ${err instanceof Error ? err.message : String(err)}`)
      send({ jsonrpc: '2.0', id, error: { code: -32603, message: 'Internal error' } })
    }
  }

  private async dispatch(method: string, params: any): Promise<unknown> {
    switch (method) {
      case 'initialize': {
        const requested = typeof params.protocolVersion === 'string' ? params.protocolVersion : ''
        return {
          protocolVersion: SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0],
          capabilities: { tools: { listChanged: false } },
          serverInfo: this.info,
          instructions: this.instructions,
        }
      }
      case 'ping':
        return {}
      case 'tools/list':
        return {
          tools: [...this.tools.values()].map(t => ({
            name: t.name,
            title: t.title,
            description: t.description,
            inputSchema: t.inputSchema,
            annotations: t.annotations,
          })),
        }
      case 'tools/call': {
        const tool = this.tools.get(params.name)
        if (!tool) throw new RpcError(-32602, `Unknown tool: ${params.name}`)
        const args = params.arguments ?? {}
        const problems = validate(tool.inputSchema, args)
        if (problems.length) {
          return { isError: true, content: [{ type: 'text', text: `Invalid arguments: ${problems.join('; ')}` }] }
        }
        return tool.handler(args)
      }
      default:
        throw new RpcError(-32601, `Method not found: ${method}`)
    }
  }
}

class RpcError extends Error {
  constructor(readonly code: number, message: string) {
    super(message)
  }
}
