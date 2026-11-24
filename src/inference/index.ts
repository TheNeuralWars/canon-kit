export * from './types.js';
export * from './prompt.js';
export * from './mock.js';
export * from './ollama.js';
export * from './nosana.js';
import { MockInference } from './mock.js';
import { OllamaLocalInference } from './ollama.js';
import { NosanaInference } from './nosana.js';
import type { InferenceAdapter } from './types.js';

/** INFERENCE_MODE=mock (default) | ollama-local | nosana. Unknown values fall back to mock. */
export function createInferenceFromEnv(env: NodeJS.ProcessEnv = process.env): InferenceAdapter {
  const mode = env.INFERENCE_MODE ?? 'mock';
  if (mode === 'ollama-local') {
    return new OllamaLocalInference({ baseUrl: env.OLLAMA_URL ?? 'http://127.0.0.1:11434', model: env.OLLAMA_MODEL ?? 'gemma3:4b', allowRemote: env.OLLAMA_ALLOW_REMOTE === '1' });
  }
  if (mode === 'nosana') {
    if (!env.NOSANA_ENDPOINT_URL) throw new Error('INFERENCE_MODE=nosana needs NOSANA_ENDPOINT_URL');
    return new NosanaInference({
      endpointUrl: env.NOSANA_ENDPOINT_URL,
      protocol: env.NOSANA_PROTOCOL === 'openai' ? 'openai' : 'ollama',
      model: env.NOSANA_MODEL ?? 'gemma3:4b-it-qat',
      apiKey: env.NOSANA_API_KEY,
      allowPaid: env.CANON_KIT_ALLOW_PAID_INFERENCE === '1',
    });
  }
  return new MockInference();
}
