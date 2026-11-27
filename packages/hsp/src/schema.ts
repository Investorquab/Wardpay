import type { HspToolName } from './client.js';
import recorded from './hsp-recorded.json' with { type: 'json' };

/**
 * The real HSP tool schemas, recorded from HSP's QA server (see hsp-recorded.json `_source`).
 * The mock checks every call against them, so a test that passes against the mock sends
 * arguments the real server accepts.
 */
interface JsonSchema {
  type?: string | string[];
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean | JsonSchema;
}

interface RecordedTool {
  name: string;
  inputSchema: JsonSchema;
  outputSchema: JsonSchema | null;
}

export const RECORDED_TOOLS = (recorded as unknown as { tools: RecordedTool[] }).tools;
export const RECORDED_CHAIN_CONFIG = (recorded as unknown as { chainConfig: ChainConfig }).chainConfig;

export interface ChainNetwork {
  chain_id: number;
  name: string;
  display_name: string;
  is_testnet: boolean;
}
export interface ChainToken {
  chain_id: number;
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  version: string;
  payment_protocol: string;
  permit2_spender?: string;
}
export interface ChainConfig {
  networks: ChainNetwork[] | null;
  tokens: ChainToken[] | null;
}

const typeOf = (v: unknown): string => {
  if (v === null) return 'null';
  if (Array.isArray(v)) return 'array';
  if (typeof v === 'number') return Number.isInteger(v) ? 'integer' : 'number';
  return typeof v;
};

function matchesType(value: unknown, schema: JsonSchema): boolean {
  if (!schema.type) return true;
  const want = Array.isArray(schema.type) ? schema.type : [schema.type];
  const got = typeOf(value);
  return want.includes(got) || (got === 'integer' && want.includes('number'));
}

/** Top-level check: required keys, no unknown keys when additionalProperties is false, and types. */
export function validateAgainst(schema: JsonSchema, value: Record<string, unknown>, what: string): string[] {
  const errors: string[] = [];
  for (const key of schema.required ?? []) {
    if (!(key in value)) errors.push(`${what}: missing required "${key}"`);
  }
  const props = schema.properties ?? {};
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(value))
      if (!(key in props)) errors.push(`${what}: unknown property "${key}"`);
  }
  for (const [key, sub] of Object.entries(props)) {
    if (key in value && !matchesType(value[key], sub))
      errors.push(`${what}: "${key}" should be ${String(sub.type)}`);
  }
  return errors;
}

export function toolSchema(name: HspToolName): RecordedTool {
  const tool = RECORDED_TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`no recorded schema for ${name}`);
  return tool;
}
