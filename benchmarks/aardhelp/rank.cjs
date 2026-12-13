// Run the checked-out search worker's lexical and production ranking functions
// in Node. Only the vector dimension varies across encoders.
const fs = require("node:fs"),
  { DatabaseSync } = require("node:sqlite");
const read = (path) => JSON.parse(fs.readFileSync(path));
const { questions, models, grid, output } = read(process.argv[2]);
const source = fs
  .readFileSync("../../aardhelp/search.js", "utf8")
  .split("// Worker-local")[0]
  .replace('import init from "./sqlite.mjs";', "")
  .replaceAll("384", "dim");
const rows = JSON.parse(
  require("node:zlib").gunzipSync(fs.readFileSync("../../aardhelp/help.gz")),
);
const sql = new DatabaseSync(":memory:");
sql.exec(
  "CREATE VIRTUAL TABLE f USING fts5(title, body, tokenize='porter unicode61')",
);
const insert = sql.prepare("insert into f(rowid,title,body) values(?,?,?)");
const official = new Set(rows.flatMap((h) => h.a.map((a) => a.toLowerCase())));
rows.forEach(({ a, b, x = [] }, i) =>
  insert.run(
    i + 1,
    [...a, ...x.filter((t) => !official.has(t.toLowerCase()))].join(" "),
    b.replace(/<(?:r|\d+,\d+,\d+)>/g, ""),
  ),
);
const api = {
  selectValues: (s, args) =>
    sql
      .prepare(s)
      .all(...args)
      .map((o) => Object.values(o)[0]),
};
const text = rows.map((h) =>
  h.b
    .replace(/<(?:r|\d+,\d+,\d+)>/g, "")
    .replace(/\s+/g, " ")
    .trim(),
);
const { lex, base, rank, load } = new Function(
  "sql",
  "rows",
  "text",
  source +
    `
db=sql;docs=rows;bodies=text;let dim;
return {lex:q=>lexical(q,true),base:q=>lexicalScores(intent(q),lexical(intent(q).expanded,true)),rank:(b,v)=>ranked(b,v).hits,
load:(s,m,d)=>{dim=d;matrix=m;spans=s;return norms=s.map((_,i)=>1/Math.hypot(...m.subarray(i*d,(i+1)*d)))}}`,
)(api, rows, text);
const lexicalMs = [],
  plans = questions.map((q) => {
    const t = performance.now(),
      plan = base(q);
    rank(plan, null); // The live UI posts interim keyword hits.
    lexicalMs.push(performance.now() - t);
    return plan;
  });
const basic = questions.map(lex);
const top = (l) => l.slice(0, 10);
const results = {
  BM25: basic.map(top),
  "Rules only": plans.map((p) => top(rank(p, null))),
};
const sorted = (s) =>
  top(
    [...s.keys()]
      .filter((i) => s.get(i) > 0)
      .sort((a, b) => s.get(b) - s.get(a)),
  );
function add(key, hits) {
  (results[key] ??= []).push(hits);
}
const timings = {};
for (const model of models) {
  const vectors = read(model.queries).vectors.map((a) => Float32Array.from(a));
  if (vectors.length !== questions.length) throw Error("Query count mismatch");
  for (const [cap, stem] of Object.entries(model.indices)) {
    const tag = model.id + "-" + cap;
    const chunks = read(stem + ".json"),
      mat = new Int8Array(fs.readFileSync(stem + ".bin")),
      dim = vectors[0].length;
    if (mat.length !== dim * chunks.length) throw Error(stem);
    const norms = load(chunks, mat, dim);
    timings[tag] = [];
    for (const [j, v] of vectors.entries()) {
      const t = performance.now(),
        live = top(rank(plans[j], v));
      timings[tag].push(performance.now() - t);
      add(tag + "-Ask", live);
      // Compute each passage once. Reuse the two highest scores for the entire grid.
      const best = new Float64Array(rows.length).fill(-Infinity),
        next = best.slice();
      for (let n = 0; n < chunks.length; n++) {
        const i = chunks[n][0];
        let dot = 0;
        for (let d = 0; d < dim; d++) dot += mat[n * dim + d] * v[d];
        const score = dot * norms[n];
        if (score > best[i]) {
          next[i] = best[i];
          best[i] = score;
        } else if (score > next[i]) next[i] = score;
      }
      const ids = rows.map((_, i) => i);
      const dense = ids.slice().sort((a, b) => best[b] - best[a]);
      add(tag + "-dense", top(dense));
      const hybrid = new Map();
      for (const [list, w] of [
        [basic[j], 1],
        [dense, 1.25],
      ])
        list
          .slice(0, 60)
          .forEach((i, k) =>
            hybrid.set(i, (hybrid.get(i) || 0) + (w * 18) / (18 + k)),
          );
      add(tag + "-hybrid", sorted(hybrid));
      for (const mode of grid.pooling) {
        const sim =
          mode === "best"
            ? best
            : best.map((b, i) =>
                Number.isFinite(next[i]) ? 0.75 * b + 0.25 * next[i] : b,
              );
        const order =
          mode === "best" ? dense : ids.slice().sort((a, b) => sim[b] - sim[a]);
        const entries = order
          .map((i, r) => [i, r])
          .filter(([i, r]) => plans[j].scores.has(i) || (r < 60 && sim[i] > 0));
        for (const k of grid.k)
          for (const w of grid.weights) {
            const scores = new Map(plans[j].scores);
            for (const [i, r] of entries)
              scores.set(i, (scores.get(i) || 0) + (w * k) / (k + r));
            const hits = sorted(scores);
            if (
              mode === "best" &&
              k === 18 &&
              w === 1.25 &&
              String(hits) !== String(live)
            )
              throw Error(
                "Grid and worker diverged " + tag + " question " + (j + 1),
              );
            add([tag, mode, k, w].join("-"), hits);
          }
      }
    }
  }
}
fs.writeFileSync(output, JSON.stringify({ results, timings, lexicalMs }));
