// seams turn adapter, model side: no model call starts after the fence, and a
// live stream is cancelled from our side (the provider connection closes)
// whether or not the provider honours its abort signal.
import type { LanguageModelV4, LanguageModelV4CallOptions, LanguageModelV4StreamPart } from '@ai-sdk/provider';

export interface FenceHost {
  fenced: boolean;
  readers: Set<ReadableStreamDefaultReader<unknown>>;
  ev(kind: string, data?: Record<string, unknown>): void;
}
export function fencedModel(model: LanguageModelV4, host: FenceHost): LanguageModelV4 {
  return {
    specificationVersion: model.specificationVersion, provider: model.provider, modelId: model.modelId, supportedUrls: model.supportedUrls,
    doGenerate: (o: LanguageModelV4CallOptions) => model.doGenerate(o),
    async doStream(options: LanguageModelV4CallOptions) {
      if (host.fenced) { host.ev('model_call_refused'); throw Error('stopped'); }
      const inner = await model.doStream(options);
      const reader = inner.stream.getReader() as ReadableStreamDefaultReader<LanguageModelV4StreamPart>;
      host.readers.add(reader as ReadableStreamDefaultReader<unknown>);
      const done = () => host.readers.delete(reader as ReadableStreamDefaultReader<unknown>);
      return { ...inner, stream: new ReadableStream<LanguageModelV4StreamPart>({
        async pull(controller) {
          try {
            const r = host.fenced ? { done: true as const, value: undefined } : await reader.read();
            if (host.fenced) { done(); await reader.cancel('stopped').catch(() => {}); controller.error(Error('stopped')); return; }
            if (r.done) { done(); controller.close(); } else controller.enqueue(r.value);
          } catch (e) { done(); controller.error(e); }
        },
        async cancel(reason) { done(); await reader.cancel(reason).catch(() => {}); },
      }) };
    },
  } as LanguageModelV4;
}
