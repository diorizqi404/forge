import { sanitizeErrorMessage } from '../security/redact.ts';
import type {
  AIProvider,
  CompletionEvent,
  CompletionRequest,
  CompletionResponse,
  ModelInfo,
} from '../types.ts';

export interface OmniRouteProviderOptions {
  baseUrl: string;
  apiKey: string | null;
  timeoutMs?: number;
}

export class OmniRouteProvider implements AIProvider {
  public readonly name = 'omniroute';
  private readonly baseUrl: string;
  private readonly apiKey: string | null;
  private readonly timeoutMs: number;

  constructor(options: OmniRouteProviderOptions) {
    const parsed = new URL(options.baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error(`Unsupported OmniRoute protocol: ${parsed.protocol}`);
    }
    this.baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 60_000;
  }

  private buildHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (this.apiKey) {
      headers['Authorization'] = `Bearer ${this.apiKey}`;
    }
    return headers;
  }

  async listModels(): Promise<ModelInfo[]> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), Math.min(this.timeoutMs, 10_000));
    try {
      const response = await fetch(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: this.buildHeaders(),
        signal: controller.signal,
      });
      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(`OmniRoute /models HTTP ${response.status}: ${body.slice(0, 200)}`);
      }
      const data = (await response.json()) as {
        data?: Array<{ id: string; object?: string; owned_by?: string }>;
      };
      const models = Array.isArray(data.data) ? data.data : [];
      return models.map((m) => ({
        id: m.id,
        object: m.object,
        owned_by: m.owned_by,
        capabilities: {
          streaming: true,
          reasoning: /reason|r1|o1|o3|thinking|pro/i.test(m.id),
          structured_output: true,
        },
      }));
    } catch (err) {
      throw new Error(`OmniRoute model discovery failed: ${sanitizeErrorMessage(err)}`);
    } finally {
      clearTimeout(timer);
    }
  }

  async complete(request: CompletionRequest): Promise<CompletionResponse> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onExternalAbort = () => controller.abort();
    request.signal?.addEventListener('abort', onExternalAbort);

    try {
      const payload: Record<string, unknown> = {
        model: request.model,
        messages: request.messages,
        stream: false,
      };
      if (typeof request.temperature === 'number') {
        payload.temperature = request.temperature;
      }
      if (typeof request.max_tokens === 'number') {
        payload.max_tokens = request.max_tokens;
      }
      if (request.reasoning_effort) {
        payload.reasoning_effort = request.reasoning_effort;
      }

      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok) {
        const body = await response.text().catch(() => '');
        throw new Error(
          `OmniRoute /chat/completions HTTP ${response.status}: ${body.slice(0, 300)}`,
        );
      }

      const data = (await response.json()) as {
        id?: string;
        model?: string;
        choices?: Array<{
          message?: { content?: string; reasoning_content?: string; reasoning?: string };
        }>;
        usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      };

      const msg = data.choices?.[0]?.message;
      return {
        id: data.id ?? `cmpl_${Date.now()}`,
        model: data.model ?? request.model,
        content: msg?.content ?? '',
        reasoning: msg?.reasoning_content ?? msg?.reasoning,
        usage: data.usage,
      };
    } catch (err) {
      throw new Error(`OmniRoute completion failed: ${sanitizeErrorMessage(err)}`);
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onExternalAbort);
    }
  }

  async *stream(request: CompletionRequest): AsyncIterable<CompletionEvent> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    const onExternalAbort = () => controller.abort();
    request.signal?.addEventListener('abort', onExternalAbort);

    try {
      const payload: Record<string, unknown> = {
        model: request.model,
        messages: request.messages,
        stream: true,
      };
      if (typeof request.temperature === 'number') {
        payload.temperature = request.temperature;
      }
      if (typeof request.max_tokens === 'number') {
        payload.max_tokens = request.max_tokens;
      }
      if (request.reasoning_effort) {
        payload.reasoning_effort = request.reasoning_effort;
      }

      const response = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: this.buildHeaders(),
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      if (!response.ok || !response.body) {
        const body = await response.text().catch(() => '');
        yield {
          type: 'error',
          error: sanitizeErrorMessage(
            `OmniRoute streaming HTTP ${response.status}: ${body.slice(0, 300)}`,
          ),
        };
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullContent = '';
      let fullReasoning = '';
      let responseId = `cmpl_${Date.now()}`;
      let responseModel = request.model;

      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line || !line.startsWith('data:')) {
            continue;
          }
          const dataStr = line.slice(5).trim();
          if (dataStr === '[DONE]') {
            continue;
          }
          try {
            const chunk = JSON.parse(dataStr) as {
              id?: string;
              model?: string;
              choices?: Array<{
                delta?: {
                  content?: string;
                  reasoning_content?: string;
                  reasoning?: string;
                };
              }>;
            };
            if (chunk.id) {
              responseId = chunk.id;
            }
            if (chunk.model) {
              responseModel = chunk.model;
            }
            const delta = chunk.choices?.[0]?.delta;
            const reasoningChunk = delta?.reasoning_content ?? delta?.reasoning;
            if (reasoningChunk) {
              fullReasoning += reasoningChunk;
              yield { type: 'reasoning', text: reasoningChunk };
            }
            if (delta?.content) {
              fullContent += delta.content;
              yield { type: 'delta', text: delta.content };
            }
          } catch {
            // Ignore malformed SSE comment/keepalive chunk
          }
        }
      }

      yield {
        type: 'done',
        response: {
          id: responseId,
          model: responseModel,
          content: fullContent,
          reasoning: fullReasoning || undefined,
        },
      };
    } catch (err) {
      yield { type: 'error', error: sanitizeErrorMessage(err) };
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', onExternalAbort);
    }
  }
}
