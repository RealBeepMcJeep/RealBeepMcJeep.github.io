import { pipeline, env } from "/dist/transformers.min.js";
env.allowRemoteModels = false;
env.allowLocalModels = true;
env.localModelPath = location.origin + "/models/";
env.backends.onnx.wasm.wasmPaths = location.origin + "/dist/";
env.backends.onnx.wasm.numThreads = 1;
self.onmessage = async ({ data: { model, questions } }) => {
  try {
    const embed = await pipeline("feature-extraction", model.repo, {
      dtype: "q8",
      device: "wasm",
    });
    const vectors = [],
      times = [];
    for (const q of questions) {
      const start = performance.now();
      const input = model.query + q.trim().replace(/\s+/g, " ");
      if (embed.tokenizer.encode(input).length > 512)
        throw Error("Query exceeds supported length");
      const result = await embed(input, {
        pooling: model.pooling,
        normalize: true,
      });
      const v = Float32Array.from(result.data);
      result.dispose?.();
      if (model.center) {
        const avg = v.reduce((a, b) => a + b) / v.length;
        for (let i = 0; i < v.length; i++) v[i] -= avg;
      }
      const norm = Math.hypot(...v);
      if (!(norm > 0)) throw Error("Invalid embedding");
      vectors.push(Array.from(v, (x) => x / norm));
      times.push(performance.now() - start);
    }
    postMessage({ vectors, times });
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
