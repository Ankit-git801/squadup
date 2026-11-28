// The only file that talks to an LLM provider. Everything else calls `llm.structured(...)`.
// If no API key is configured, or a call fails, times out, is refused or returns something that
// does not match the schema, the caller gets `null` and uses its non-LLM fallback instead.
//
// Providers (LLM_PROVIDER): "anthropic" (Claude, via the SDK) or "groq" (OpenAI-compatible HTTP API).
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { z } from 'zod';
import { config } from '../../../config.js';
import { logger } from '../../../lib/logger.js';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';

let anthropicClient;
function getAnthropic() {
  anthropicClient ??= new Anthropic({ apiKey: config.llm.apiKey, timeout: config.llm.timeoutMs, maxRetries: 1 });
  return anthropicClient;
}

async function anthropicStructured({ name, system, prompt, schema }) {
  const response = await getAnthropic().messages.parse({
    model: config.llm.model,
    max_tokens: 4000,
    system,
    messages: [{ role: 'user', content: prompt }],
    // These are short, well-specified tasks: low effort keeps them fast and cheap.
    output_config: { effort: 'low', format: zodOutputFormat(schema) },
  });
  if (response.stop_reason !== 'end_turn' || !response.parsed_output) {
    logger.warn('llm_unusable_answer', { name, provider: 'anthropic', stopReason: response.stop_reason });
    return null;
  }
  return response.parsed_output;
}

/** zod -> plain JSON Schema for an OpenAI-style `response_format`. */
function toJsonSchema(schema) {
  const { $schema, ...json } = z.toJSONSchema(schema);
  return json;
}

async function groqRequest(body) {
  return fetch(GROQ_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.llm.apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(config.llm.timeoutMs),
  });
}

async function groqStructured({ name, system, prompt, schema }) {
  const body = {
    model: config.llm.model,
    max_tokens: 4000,
    temperature: 0.3,
    messages: [
      { role: 'system', content: `${system}\n\nReply with a single JSON object only, matching the given schema.` },
      { role: 'user', content: prompt },
    ],
    response_format: { type: 'json_schema', json_schema: { name, schema: toJsonSchema(schema) } },
  };
  let res = await groqRequest(body);
  // One retry on rate limit or a server error; anything else falls back immediately.
  if (res.status === 429 || res.status >= 500) res = await groqRequest(body);
  if (!res.ok) {
    const detail = (await res.text()).slice(0, 300);
    throw new Error(`groq http ${res.status}: ${detail}`);
  }
  const data = await res.json();
  const choice = data.choices?.[0];
  if (!choice || choice.finish_reason !== 'stop' || !choice.message?.content) {
    logger.warn('llm_unusable_answer', { name, provider: 'groq', stopReason: choice?.finish_reason });
    return null;
  }
  let json;
  try {
    json = JSON.parse(choice.message.content);
  } catch {
    logger.warn('llm_unusable_answer', { name, provider: 'groq', stopReason: 'invalid_json' });
    return null;
  }
  // The callers sanitise further; here we only guarantee the shape.
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    logger.warn('llm_unusable_answer', { name, provider: 'groq', stopReason: 'schema_mismatch' });
    return null;
  }
  return parsed.data;
}

/** Test seam: replace the implementation to simulate LLM answers or failures. */
let override = null;
export function setLlmOverride(fn) {
  override = fn;
}

export const llm = {
  get enabled() {
    return Boolean(override || config.llm.apiKey);
  },

  /**
   * Ask for an answer that matches `schema` (a zod object).
   * @returns the parsed object, or null if the LLM is unavailable or its answer is unusable.
   */
  async structured({ name, system, prompt, schema }) {
    if (override) return override({ name, system, prompt, schema });
    if (!config.llm.apiKey) return null;
    try {
      const call = config.llm.provider === 'groq' ? groqStructured : anthropicStructured;
      return await call({ name, system, prompt, schema });
    } catch (err) {
      logger.warn('llm_call_failed', { name, provider: config.llm.provider, error: err.message });
      return null;
    }
  },
};
