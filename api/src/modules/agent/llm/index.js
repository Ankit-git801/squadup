// The only file that talks to an LLM provider. Everything else calls `llm.structured(...)`.
// If no API key is configured, or a call fails, times out, is refused or returns something that
// does not match the schema, the caller gets `null` and uses its non-LLM fallback instead.
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { config } from '../../../config.js';
import { logger } from '../../../lib/logger.js';

let client;
function getClient() {
  if (!config.llm.apiKey) return null;
  client ??= new Anthropic({ apiKey: config.llm.apiKey, timeout: config.llm.timeoutMs, maxRetries: 1 });
  return client;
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
    const anthropic = getClient();
    if (!anthropic) return null;
    try {
      const response = await anthropic.messages.parse({
        model: config.llm.model,
        max_tokens: 4000,
        system,
        messages: [{ role: 'user', content: prompt }],
        // These are short, well-specified tasks: low effort keeps them fast and cheap.
        output_config: { effort: 'low', format: zodOutputFormat(schema) },
      });
      if (response.stop_reason !== 'end_turn' || !response.parsed_output) {
        logger.warn('llm_unusable_answer', { name, stopReason: response.stop_reason });
        return null;
      }
      return response.parsed_output;
    } catch (err) {
      logger.warn('llm_call_failed', { name, error: err.message });
      return null;
    }
  },
};
