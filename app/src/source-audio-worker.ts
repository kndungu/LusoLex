import { env, pipeline } from '@huggingface/transformers';

env.allowLocalModels = false;
if (env.backends.onnx.wasm) env.backends.onnx.wasm.numThreads = 1;

self.onmessage = async ({ data }: MessageEvent<Float32Array>) => {
  try {
    let lastProgress = 0;
    const transcriber = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
      device: 'wasm', dtype: 'q8', revision: 'ff4177021cc41f7db950912b73ea4fdf7d01d8e7',
      progress_callback: (item) => {
        if (item.status === 'progress' && Date.now() - lastProgress > 250) {
          self.postMessage({ progress: 'Downloading the Portuguese speech model…' });
          lastProgress = Date.now();
        }
      },
    });
    try {
      self.postMessage({ progress: 'Transcribing the recording on this device…' });
      const result = await transcriber(data, { language: 'portuguese', task: 'transcribe',
        return_timestamps: true, chunk_length_s: 25, stride_length_s: 4 });
      self.postMessage({ result: Array.isArray(result) ? result[0] : result });
    } finally { await transcriber.dispose(); }
  } catch {
    self.postMessage({ failed: true });
  }
};
