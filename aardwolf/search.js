import init from "./sqlite.mjs";
let db, docs, model, matrix;
async function setup(rows) {
  docs = rows;
  const sqlite = await init({ printErr: console.warn });
  db = new sqlite.oo1.DB(":memory:");
  db.exec(
    "CREATE VIRTUAL TABLE f USING fts5(title, body, tokenize='porter unicode61')",
  );
  db.transaction(() => {
    const s = db.prepare("insert into f(rowid,title,body) values(?,?,?)");
    try {
      docs.forEach(({ a, b, x = [] }, i) =>
        s
          .bind([
            i + 1,
            [...a, ...x].join(" "),
            b.replace(/<(?:r|\d+,\d+,\d+)>/g, ""),
          ])
          .stepReset(),
      );
    } finally {
      s.finalize();
    }
  });
  postMessage({ ready: true });
}
function lexical(q, ask) {
  const tokens = q.match(/[\p{L}\p{N}]+/gu)?.slice(0, 24) || [];
  if (!tokens.length) return [];
  const parts = tokens
    .filter(
      (t) =>
        !ask ||
        !/^([ai]|is|the|how|can|do|what|to|in|of|on|my|and|your|does|you|where|are|for|when|with|an|from)$/i.test(
          t,
        ),
    )
    .map((t) => '"' + t + '"*');
  if (!parts.length) return [];
  return db.selectValues(
    "SELECT rowid-1 FROM f WHERE f MATCH ? ORDER BY bm25(f,12,1)",
    [parts.join(ask ? " OR " : " AND ")],
  );
}
async function load() {
  const base =
    "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";
  const { pipeline, env } = await import(base + "transformers.min.js");
  env.allowLocalModels = false;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = base;
  const raw = new Int8Array(await (await fetch("./vectors.bin")).arrayBuffer());
  if (raw.length !== docs.length * 384) throw Error("Vector count mismatch");
  matrix = docs.map((_, i) => {
    const v = raw.subarray(i * 384, i * 384 + 384),
      norm = Math.hypot(...v);
    return Float32Array.from(v, (n) => n / norm);
  });
  return pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
    dtype: "q8",
    device: "wasm",
  });
}
onmessage = async ({ data: { rows, id, q, ask } }) => {
  try {
    if (rows) return await setup(rows);
    const hits = lexical(q, ask);
    if (!ask) return postMessage({ id, hits });
    postMessage({ id, hits, loading: true });
    try {
      const embed = await (model ??= load());
      const { data: v } = await embed(q, { pooling: "mean", normalize: true });
      const dense = matrix
        .map((a, i) => [i, a.reduce((s, x, j) => s + x * v[j], 0)])
        .sort((a, b) => b[1] - a[1]);
      const ranks = new Map(hits.slice(0, 60).map((i, j) => [i, 1 / (61 + j)]));
      dense
        .slice(0, 60)
        .forEach(([i], j) =>
          ranks.set(i, (ranks.get(i) || 0) + 1.25 / (61 + j)),
        );
      postMessage({
        id,
        hits: [...ranks.keys()].sort((a, b) => ranks.get(b) - ranks.get(a)),
        semantic: true,
      });
    } catch (e) {
      console.error(e);
      model = null;
      postMessage({ id, hits, failed: true });
    }
  } catch (e) {
    console.error(e);
    postMessage({ error: true });
  }
};
