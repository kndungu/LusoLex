import { env, pipeline } from '@huggingface/transformers';
env.allowLocalModels = false;
if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1;
self.onmessage = async ({ data }: MessageEvent<string[]>) => {
  try {
    const model = await pipeline('translation', 'Xenova/opus-mt-ROMANCE-en', {
      device: 'wasm',
      dtype: 'q8',
      revision: 'f60feaabe8bb435a5871e7702b25f53a01e770f8',
    });
    const result: string[] = [];
    for (const line of data) {
      const output = await model(line, { max_new_tokens: 160, num_beams: 1 } as Parameters<typeof model>[1]);
      const first = Array.isArray(output[0]) ? output[0][0] : output[0];
      const text = first.translation_text.trim();
      if (!text) throw new Error();
      result.push(text);
      self.postMessage({ done: result.length });
    }
    self.postMessage({ result });
  } catch {
    self.postMessage({ failed: true });
  }
};
