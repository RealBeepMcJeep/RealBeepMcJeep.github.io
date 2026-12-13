// A fresh process per model keeps one model's peak RSS out of another's.
import fs from "node:fs";
import { AutoTokenizer, env } from "@huggingface/transformers";
import * as ort from "onnxruntime-web";
const [dir, jobFile, output] = process.argv.slice(2);
const { model, questions } = JSON.parse(fs.readFileSync(jobFile));
env.allowRemoteModels = false;
env.localModelPath = dir + "/";
ort.env.wasm.numThreads = 1;
const start = performance.now();
const tok = await AutoTokenizer.from_pretrained(model.repo);
const sess = await ort.InferenceSession.create(
  fs.readFileSync(dir + "/" + model.repo + "/onnx/model_quantized.onnx"),
  { executionProviders: ["wasm"] },
);
const ready = performance.now() - start,
  times = [],
  vectors = [];
for (const q of questions) {
  const t = performance.now();
  const inp = tok(model.query + q),
    args = {};
  for (const key of sess.inputNames) {
    const x = inp[key] ?? inp.input_ids;
    if (!inp[key] && key !== "token_type_ids")
      throw Error("Unsupported input " + key);
    args[key] = new ort.Tensor(
      "int64",
      inp[key] ? x.data : new BigInt64Array(x.data.length),
      x.dims,
    );
  }
  const out = (await sess.run(args))[sess.outputNames[0]],
    dim = out.dims.at(-1);
  let v = new Float32Array(dim);
  for (let j = 0; j < (model.pooling === "cls" ? dim : out.data.length); j++)
    v[j % dim] += out.data[j];
  if (model.center) {
    const mean = v.reduce((a, b) => a + b) / dim;
    v = v.map((x) => x - mean);
  }
  const norm = Math.hypot(...v);
  if (!(norm > 0)) throw Error("Bad embedding");
  vectors.push(Array.from(v, (x) => x / norm));
  times.push(performance.now() - t);
}
fs.writeFileSync(
  output,
  JSON.stringify({
    ready,
    times,
    peakKiB: process.resourceUsage().maxRSS,
    vectors,
  }),
);
