let spans,
  norms,
  bodies = [],
  latest = 0;
import init from "./sqlite.mjs";
let db, docs, model, matrix;
async function setup(rows) {
  docs = rows;
  for (const [i, h] of docs.entries()) {
    bodies.push(
      h.b
        .replace(/<(?:r|\d+,\d+,\d+)>/g, "")
        .replace(/\s+/g, " ")
        .trim(),
    );
  }
  const official = new Set(
    rows.flatMap((h) => h.a.map((a) => a.toLowerCase())),
  );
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
            [...a, ...x.filter((t) => !official.has(t.toLowerCase()))].join(
              " ",
            ),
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
  const tokens = q.match(/[\p{L}\p{N}]+/gu) || [];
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
const repo = "Xenova/bge-small-en-v1.5",
  revision = "ea104dacec62c0de699686887e3f920caeb4f3e3";
const prefix = "Represent this sentence for searching relevant passages: ";
async function sha(bytes) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
    (c) => c.toString(16).padStart(2, "0"),
  ).join("");
}
async function load() {
  const buf = await (await fetch("./semantic.bin?v=705152fd")).arrayBuffer();
  if (
    (await sha(buf)) !==
    "705152fdcc9286fa06db7be6413fe5f406f3a84d298493675cb36c19620127f3"
  )
    throw Error("Semantic index failed validation");
  const end = 4 + new DataView(buf).getUint32(0, true);
  const meta = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buf, 4, end - 4)),
  );
  if (
    meta.model !== repo ||
    meta.revision !== revision ||
    meta.source !==
      (await sha(new TextEncoder().encode(JSON.stringify(docs)))) ||
    buf.byteLength - end !== 384 * meta.rows.length
  )
    throw Error("Semantic index and helpfiles are out of sync");
  spans = meta.rows;
  matrix = new Int8Array(buf, end);
  norms = spans.map(
    (_, i) => 1 / Math.hypot(...matrix.subarray(i * 384, (i + 1) * 384)),
  );
  const base =
    "https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.8.1/dist/";
  const { pipeline, env } = await import(base + "transformers.min.js");
  env.allowLocalModels = false;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.wasmPaths = base;
  return pipeline("feature-extraction", repo, {
    revision,
    dtype: "q8",
    device: "wasm",
  });
}
// Query expansion and evidence scoring. These rules inspect the help text,
// never row IDs. Only add intent weight for recognizable player actions.
function intent(q) {
  const s = q
    .toLowerCase()
    .replace(/\btps?\b/g, "trivia points")
    .replace(/\bqps?\b/g, "quest points");
  const amount = s.match(
    /\b(one|two|three|four|five|six|seven|ten|fifteen|twenty|\d+)\s*trivia points?\b/,
  )?.[1];
  const tp = /\btrivia (?:points?|tokens?)\b/.test(s);
  const cost =
    /\b(spend\w*|buy\w*|purchas\w*|use[sd]?|worth|shop\w*|costs?|prices?|options?|redeem|pay|do with)\b/.test(
      s,
    );
  const gear =
    /\b(item\w*|objects?|gear|equipment|armor|armour|weapons?|swords?|belongings?|stuff)\b/.test(
      s,
    );
  const flags = [];
  if (tp && /tokens?/.test(s)) flags.push("token");
  else if (
    tp &&
    /\b(earn\w*|gain\w*|obtain|get|farm\w*|win|collect|make)\b/.test(s) &&
    !cost
  )
    flags.push("earn");
  else if (tp && cost) flags.push("spend");
  if (
    /\b(?:first|start|begin|request)\b/.test(s) &&
    /\bquest\b/.test(s) &&
    !/points|global/.test(s)
  )
    flags.push("questStart");
  if (/quest points?/.test(s) && cost && !tp) flags.push("qp");
  if (
    /\bportals?\b/.test(s) &&
    (tp || s.includes("trivia portal")) &&
    !s.includes("chaos") &&
    !flags.includes("token")
  )
    flags.push("portal");
  if (s.includes("chaos portal")) flags.push("chaos");
  if (
    gear &&
    !/deal|offen[cs]e|inflict|cause|flag.*damage|damage type/.test(s) &&
    /\b(burn\w*|fire\w*|flames?|acid|scorch\w*|ignit\w*)\b/.test(s) &&
    !/\b(attack|enemy|inflict|cause|offensive)\b/.test(s)
  )
    flags.push("fire");
  if (
    /disarm|knock.*(?:hand|weapon)|lose.*grip/.test(s) &&
    /stop|prevent|avoid|protect|resist|my|me\b|cannot|can't|keep/.test(s)
  )
    flags.push("grip");
  if (
    /\b(corpse|body|died|dying|death)\b/.test(s) &&
    /recover|back|retriev|find|lost|loot/.test(s)
  )
    flags.push("corpse");
  if (
    /\b(remove|get rid of|cancel\w*|strip|end|drop|clear|dispel)\b/.test(s) &&
    /buff|beneficial|benign|myself.*spell|spell.*myself/.test(s) &&
    !gear
  )
    flags.push("buff");
  if (/\bdrop\w*\b/.test(s) && gear && /accident|avoid|prevent|stop/.test(s))
    flags.push("drop");
  if (gear && /lighter|heavier|halve|weight|weigh less/.test(s))
    flags.push("weight");
  const expand = {
    weight: "setweight halve double",
    fire: "fireproof burnproof burn-proof",
    grip: "nodisarm disarm grip",
    spend: "tpspend",
    corpse: "corpse retrieval",
    buff: "cancellation benign",
    drop: "unkeep",
  };
  return {
    s,
    amount: amount ? numeric(amount) : null,
    flags,
    expanded: s + " " + flags.map((f) => expand[f] || "").join(" "),
  };
}
function numeric(s) {
  return (
    Number(s) ||
    {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      ten: 10,
      fifteen: 15,
      twenty: 20,
    }[s]
  );
}
function evidence({ flags, s, amount }, h, text) {
  const t = text.toLowerCase(),
    title = h.a[0].toLowerCase();
  let bonus = 0,
    at = -1;
  const hit = (n, pattern) => {
    const j = t.search(pattern);
    if (j >= 0) {
      bonus += n;
      at = j;
    }
  };
  for (const f of flags) {
    switch (f) {
      case "weight":
        hit(2, /halve or double|setweight <object/);
        break;
      case "questStart":
        hit(2, /quest request/);
        hit(1, /runto quest/);
        break;
      case "spend": {
        const specific =
          flags.includes("portal") ||
          /\b(weapon|armou?r|item|gear|vault|rename|enchant|aura|corpse|weight|flag|bag|manor|graffiti|auction|keyword|sword|title|change|storage)s?\b/.test(
            s,
          );
        const prices = [
          ...t.matchAll(
            /\b(\d+|one|two|three|four|five|six|seven|ten|fifteen|twenty)\s*(?:tps?\b|trivia points?\b)/g,
          ),
        ].filter((m) => !/\b(?:sell|resell|refund|receive|earn|award)\w*\b[^.!?]{0,30}$/.test(
          t.slice(Math.max(0, m.index - 45), m.index),
        ));
        const distinct = new Set(prices.map((m) => numeric(m[1])));
        if (
          /removed from the game|^history\d/i.test(t) ||
          /^history\d/.test(title)
        ) {
          bonus -= 3;
          break;
        }
        if (distinct.size) {
          if (!specific && !amount)
            bonus +=
              Math.min(2, Math.log2(1 + distinct.size) * 0.85) +
              Math.min(1.8, (t.match(/\(\d+tps?\)/g) || []).length * 0.3);
          else bonus += 0.35;
          hit(
            0.5,
            /\b(?:costs?|pay|purchase|buy|for a cost|at a cost)\b.{0,58}(?:trivia points?|\d+\s*tp)/,
          );
          if (!specific) hit(0.35, /\b\d+\s*tps?\b/);
        } else bonus -= 0.9;
        hit(
          specific || amount ? 0.1 : 2,
          /allows you to spend trivia points|trivia points can be used to purchase/,
        );
        if (/\b(?:weapon|sword|gear|armor|item)s?\b/.test(s))
          if (distinct.size) hit(0.7, /weapon|equipment/);
        if (amount) {
          const price = prices.find((m) => numeric(m[1]) === amount);
          if (price) {
            bonus += 1.8;
            at = price.index;
          } else bonus -= 2;
        }
        break;
      }
      case "chaos":
        if (/buy|spend|get|purchase|cost|ingredient/.test(s))
          hit(
            2,
            /blank chaos portals can be purchased|give you a chaos portal ingredient/,
          );
        break;
      case "portal":
        hit(
          4,
          /(?:\d+ trivia points.{0,40}portal|trivia portal costs|cost: 15 trivia points)/,
        );
        hit(1.6, /pay .{0,28} to have a personal portal/);
        break;
      case "earn":
        hit(
          2,
          /obtain trivia points|earn trivia points|award a trivia point|reward.{0,32}trivia point|convert quest points into trivia points/,
        );
        break;
      case "token":
        hit(
          2,
          /holding the token|trivia point token:|token removes a trivia point/,
        );
        break;
      case "qp":
        hit(2, /through the use of quest points|buy wishes|purchase mastery/);
        break;
      case "fire":
        hit(1.8, /burn[- ]?proof/);
        hit(
          1.8,
          /temporarily adds the burn-proof|flags \(such as burn-proof|makes the item burn-proof|burn-proof\*\s+magical/,
        );
        hit(
          1.1,
          /cast fireproof|setflags .{0,55}burn-proof|keepflag\/burnproof/,
        );
        if (!s.includes("clan") && h.c === "Clan equipment") bonus -= 1.3;
        if (/permanent|without casting/.test(s))
          hit(1.8, /may be toggled|makes the item burn-proof/);
        break;
      case "grip":
        hit(1.6, /nodisarm|difficult to disarm/);
        hit(
          2,
          /nodisarm flag added|keep hold of your weapon|this item cannot be disarmed/,
        );
        break;
      case "corpse":
        hit(1.8, /retrieving your corpse|retrieve your corpse|tpspend corpse/);
        break;
      case "buff":
        hit(3, /benign spells|remove magical effects/);
        break;
      case "drop":
        hit(2, /drop all|prevents accidental dropping/);
        break;
    }
  }
  if (
    title.length > 4 &&
    s.includes(title) &&
    title.includes(" ") &&
    !["trivia points", "quest points"].includes(title)
  )
    bonus += 2;
  if (
    !/histor|retired|removed|former/.test(s) &&
    /only to preserve .*history|has been removed from the game|no longer an active aardwolf clan/.test(
      t,
    )
  )
    bonus -= 4;
  if (!amount && flags.includes("spend") && !flags.includes("portal")) {
    const price = t.search(
      /\b\d+tp\*+\s*-|\b\w+ is [^.]{1,55}\(\d+tp\)|\w+ \(\d+tps\)|at a cost of \w+ trivia points|costs \d+ trivia points per item/,
    );
    if (price >= 0) at = price;
  }
  if (flags.includes("fire")) {
    const proof = t.search(
      /(?:this spell temporarily|certain object flags|this flag may be purchased|burn-proof\*|4tp\*\*- add keepflag)/,
    );
    if (proof >= 0) at = proof;
  }
  return { bonus, at };
}
function lexicalScores(plan, hits) {
  const scores = new Map(),
    snippets = {};
  for (let j = 0; j < hits.length; j++) scores.set(hits[j], 18 / (18 + j));
  for (const [i, text] of bodies.entries()) {
    const { bonus, at } = evidence(plan, docs[i], text);
    if (bonus !== 0 || scores.has(i))
      scores.set(i, (scores.get(i) || 0) + bonus);
    if (bonus > 0 && at >= 0) snippets[i] = at;
  }
  return { scores, snippets };
}
function ranked(base, v) {
  const scores = new Map(base.scores),
    snippets = { ...base.snippets };
  if (v) {
    const best = new Map();
    for (let n = 0; n < spans.length; n++) {
      const [i, start] = spans[n];
      let dot = 0;
      for (let j = 0; j < 384; j++) dot += matrix[n * 384 + j] * v[j];
      const score = dot * norms[n];
      if (!best.has(i) || best.get(i).score < score)
        best.set(i, { score, start });
    }
    const dense = [...best].sort((a, b) => b[1].score - a[1].score);
    // Limit the semantic-only tail, while retaining every lexical match.
    for (const [j, [i, b]] of dense.entries()) {
      if (!scores.has(i) && (j >= 60 || b.score <= 0)) continue;
      scores.set(i, (scores.get(i) || 0) + (1.25 * 18) / (18 + j));
      snippets[i] ??= b.start;
    }
  }
  return {
    hits: [...scores.keys()]
      .filter((i) => scores.get(i) > 0)
      .sort((a, b) => scores.get(b) - scores.get(a)),
    snippets,
  };
}
// Worker-local only. Keys and vectors disappear when the worker exits.
const vectors = new Map(),
  pending = new Map();
const maxQueries = 256;
async function queryVector(q, id) {
  const key = q.trim().replace(/\s+/g, " ");
  if (vectors.has(key)) {
    const v = vectors.get(key);
    vectors.delete(key);
    vectors.set(key, v);
    return v;
  }
  if (pending.has(key)) {
    const v = await pending.get(key);
    if (v || latest !== id) return v;
  }
  const job = (async () => {
    const embed = await (model ??= load().catch((err) => {
      model = null;
      throw err;
    }));
    if (latest !== id) return null;
    const input = prefix + key;
    if (embed.tokenizer.encode(input).length > 512)
      throw Error("Query exceeds 512 tokens");
    const result = await embed(input, { pooling: "cls", normalize: true });
    const v = Float32Array.from(result.data);
    result.dispose?.();
    if (vectors.size >= maxQueries) vectors.delete(vectors.keys().next().value);
    vectors.set(key, v);
    return v;
  })();
  pending.set(key, job);
  try {
    return await job;
  } finally {
    pending.delete(key);
  }
}
onmessage = async ({ data: { rows, id, q, ask } }) => {
  try {
    if (rows) return await setup(rows);
    latest = id;
    if (q == null) return;
    if (!/[\p{L}\p{N}]/u.test(q)) return postMessage({ id, hits: [] });
    const hits = lexical(ask ? intent(q).expanded : q, ask);
    if (!ask) return postMessage({ id, hits });
    const base = lexicalScores(intent(q), hits);
    const interim = ranked(base, null);
    postMessage({ id, ...interim, loading: true });
    try {
      const v = await queryVector(q, id);
      if (!v || id !== latest) return;
      postMessage({ id, ...ranked(base, v), semantic: true });
    } catch (e) {
      console.error(e);
      postMessage({ id, ...interim, failed: true });
    }
  } catch (e) {
    console.error(e);
    postMessage({ error: true });
  }
};
