import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/**
 * HSP Agentic Payment is an MCP server (Streamable HTTP). Wardpay only needs `callTool`.
 * Two implementations: LiveHspClient (the real server) and MockHspClient (mock.ts).
 */
export interface HspClient {
  readonly mode: 'live' | 'mock';
  /** Calls one tool and returns its structured result. Throws HspToolError or HspUnavailableError. */
  callTool(name: HspToolName, args: Record<string, unknown>): Promise<Record<string, unknown>>;
  close?(): Promise<void>;
}

export const HSP_TOOL_NAMES = [
  'get_chain_config',
  'create_order',
  'get_order',
  'estimate_fee',
  'prepare_payment',
  'finalize_payment',
  'submit_payment',
  'query_payment',
] as const;
export type HspToolName = (typeof HSP_TOOL_NAMES)[number];

export const HSP_QA_URL = 'https://mcp-qa.hashkeymerchant.com/';

/** HSP refused or could not be reached (most often: this server's IP is not on HSP's allowlist). */
export class HspUnavailableError extends Error {
  readonly code = 'hsp_unavailable';
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'HspUnavailableError';
  }
}

/** HSP answered, but the tool reported an error. */
export class HspToolError extends Error {
  readonly code = 'hsp_tool_error';
  constructor(
    readonly tool: string,
    message: string,
  ) {
    super(`${tool}: ${message}`);
    this.name = 'HspToolError';
  }
}

const ALLOWLIST_HINT = 'HSP only accepts calls from allowlisted IPs; run this on the allowlisted server.';

/** Parse a tool result: structuredContent when present, otherwise the JSON text content. */
export function toolResultToObject(tool: string, result: unknown): Record<string, unknown> {
  const r = result as {
    isError?: boolean;
    structuredContent?: unknown;
    content?: Array<{ type: string; text?: string }>;
  };
  const text = (r.content ?? [])
    .filter((c) => c.type === 'text' && typeof c.text === 'string')
    .map((c) => c.text)
    .join('\n');
  if (r.isError) throw new HspToolError(tool, text.slice(0, 500) || 'unknown error');
  if (r.structuredContent && typeof r.structuredContent === 'object')
    return r.structuredContent as Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      return parsed as Record<string, unknown>;
  } catch {
    // fall through
  }
  throw new HspToolError(tool, 'result is not a JSON object');
}

export class LiveHspClient implements HspClient {
  readonly mode = 'live' as const;
  private client: Client | null = null;
  private connecting: Promise<Client> | null = null;

  constructor(
    private readonly url: string = HSP_QA_URL,
    private readonly timeoutMs = 30_000,
  ) {}

  private async connect(): Promise<Client> {
    if (this.client) return this.client;
    if (!this.connecting) {
      this.connecting = (async () => {
        const client = new Client({ name: 'wardpay', version: '0.1.0' });
        try {
          await client.connect(new StreamableHTTPClientTransport(new URL(this.url)));
        } catch (error) {
          this.connecting = null;
          throw new HspUnavailableError(`Could not connect to HSP at ${this.url}. ${ALLOWLIST_HINT}`, {
            cause: error,
          });
        }
        this.client = client;
        return client;
      })();
    }
    return this.connecting;
  }

  async callTool(name: HspToolName, args: Record<string, unknown>): Promise<Record<string, unknown>> {
    const client = await this.connect();
    let result: unknown;
    try {
      result = await client.callTool({ name, arguments: args }, undefined, { timeout: this.timeoutMs });
    } catch (error) {
      // A dropped session: reconnect once on the next call.
      this.client = null;
      this.connecting = null;
      const message = error instanceof Error ? error.message : String(error);
      if (/40[13]|forbidden|ECONN|fetch failed|timed? ?out/i.test(message)) {
        throw new HspUnavailableError(
          `HSP did not answer ${name}: ${message.slice(0, 200)}. ${ALLOWLIST_HINT}`,
          {
            cause: error,
          },
        );
      }
      throw new HspToolError(name, message.slice(0, 500));
    }
    return toolResultToObject(name, result);
  }

  async close(): Promise<void> {
    await this.client?.close();
    this.client = null;
    this.connecting = null;
  }
}
