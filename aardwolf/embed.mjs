import { pipeline, env } from "@huggingface/transformers";
import { gunzipSync } from "node:zlib";
import fs from "node:fs";
env.localModelPath = "./models/";
const docs = JSON.parse(gunzipSync(fs.readFileSync("help.gz")));
const embed = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
  dtype: "q8",
  session_options: { intraOpNumThreads: 4 },
});
const items = docs
  .map(({ a, b }, i) => ({
    i,
    s:
      a.join(" ") +
      ". " +
      b
        .replace(/<(?:r|\d+,\d+,\d+)>/g, "")
        .replace(/\s+/g, " ")
        .slice(0, 1050),
  }))
  .sort((a, b) => a.s.length - b.s.length);
const out = new Int8Array(384 * docs.length);
for (let i = 0; i < items.length; i += 12) {
  const batch = items.slice(i, i + 12);
  const v = await embed(
    batch.map((x) => x.s),
    { pooling: "mean", normalize: true },
  );
  batch.forEach(({ i }, n) => {
    const vec = v.data.slice(n * 384, n * 384 + 384);
    const scale = 127 / Math.max(...vec.map(Math.abs));
    out.set(
      vec.map((x) => Math.round(x * scale)),
      i * 384,
    );
  });
  if (i % 120 === 0) console.log(i);
}
fs.writeFileSync("vectors.bin", out);
