// Scripted mock language model (AI SDK LanguageModelV4). No network, no keys.
// It streams fixed tokens on a fixed cadence, can emit one tool call, and can be
// told to ignore its abort signal. Every chunk it hands to its consumer is
// reported to the test witness (see witness.ts); the model itself calls nothing.
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider';

export interface Script {
  tokens: number;          // text tokens per text step
  tokenMs: number;         // delay between tokens
  ignoreAbort: boolean;    // keep producing after the abort signal fires
  tool?: string;           // tool to call on the first step (none: text only)
  toolInput?: Record<string, unknown>;
}
export type ModelEvent = (kind: string, data?: Record<string, unknown>) => void;

const usage = (out: number) => ({
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: out, text: out, reasoning: 0 },
});

export class ScriptedModel implements LanguageModelV4 {
  readonly specificationVersion = 'v4';
  readonly provider = 'seams-mock';
  readonly modelId = 'scripted-v1';
  readonly supportedUrls = {};
  constructor(private script: Script, private event: ModelEvent) {}

  async doGenerate(): Promise<never> { throw Error('ScriptedModel streams only'); }

  async doStream(options: LanguageModelV4CallOptions) {
    const s = this.script, signal = options.abortSignal;
    const toolResults = options.prompt.filter(m => m.role === 'tool').length;
    const callTool = !!s.tool && toolResults === 0;
    this.event('model_call', { step: toolResults, continuation: toolResults > 0, tool: callTool ? s.tool : null });
    let cancelled = false, timer: ReturnType<typeof setTimeout> | undefined;
    const event = this.event;
    const stream = new ReadableStream<LanguageModelV4StreamPart>({
      start(controller) {
        const put = (part: LanguageModelV4StreamPart) => {
          if (cancelled) return false;
          try { controller.enqueue(part); return true; } catch { cancelled = true; return false; }
        };
        put({ type: 'stream-start', warnings: [] });
        if (callTool) {
          // One tool call after a short think time.
          timer = setTimeout(() => {
            if (signal?.aborted && !s.ignoreAbort) { try { controller.error(signal.reason ?? Error('aborted')); } catch {} return; }
            const id = `call-${Date.now().toString(36)}`;
            if (put({ type: 'tool-call', toolCallId: id, toolName: s.tool!, input: JSON.stringify(s.toolInput ?? {}) })) event('model_chunk', { part: 'tool-call' });
            put({ type: 'finish', usage: usage(1), finishReason: { unified: 'tool-calls', raw: 'tool_calls' } });
            try { controller.close(); } catch {}
          }, s.tokenMs);
          return;
        }
        put({ type: 'text-start', id: 't' });
        let i = 0;
        const tick = () => {
          if (signal?.aborted && !s.ignoreAbort) { try { controller.error(signal.reason ?? Error('aborted')); } catch {} return; }
          if (i >= s.tokens) {
            put({ type: 'text-end', id: 't' });
            put({ type: 'finish', usage: usage(s.tokens), finishReason: { unified: 'stop', raw: 'stop' } });
            try { controller.close(); } catch {}
            return;
          }
          // A delivered chunk is model work that reached the consumer.
          if (put({ type: 'text-delta', id: 't', delta: `tok${i} ` })) event('model_chunk', { part: 'text-delta', i });
          else return; // the consumer cancelled the stream: a real connection would be closed now
          i++;
          timer = setTimeout(tick, s.tokenMs);
        };
        timer = setTimeout(tick, s.tokenMs);
      },
      cancel() {
        cancelled = true;
        if (timer !== undefined) clearTimeout(timer);
        event('model_stream_cancelled');
      },
    });
    return { stream };
  }
}
