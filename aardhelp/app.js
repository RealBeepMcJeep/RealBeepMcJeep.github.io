function safeStorage(type) {
  const fallback = new Map();
  return {
    getItem(k) {
      try {
        return window[type].getItem(k) ?? fallback.get(k);
      } catch {
        return fallback.get(k);
      }
    },
    setItem(k, v) {
      fallback.set(k, String(v));
      try {
        window[type].setItem(k, v);
      } catch {}
    },
  };
}
const prefs = safeStorage("localStorage"),
  session = safeStorage("sessionStorage");
let submitted = 0;
if ("serviceWorker" in navigator)
  navigator.serviceWorker.register("./sw.js", { scope: "./" }).catch(() => {});
const $ = (s) => document.querySelector(s),
  el = (tag, t) => {
    const e = document.createElement(tag);
    e.textContent = t;
    return e;
  };
const icons = {
  menu: "M3 5h18M3 12h18M3 19h18",
  x: "M5 5l14 14M5 19L19 5",
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0M15 15l6 6",
  star: "M10 4Q11 13 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2v6M16 5h6",
  left: "M20 12H4m7-7-7 7 7 7",
  right: "M4 12h16m-7-7 7 7-7 7",
  sun: "M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l2 2m12 12 2 2M4 20l2-2M18 6l2-2",
  link: "M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2",
  underline: "M6 4v6a6 6 0 0 0 12 0V4M4 21h16",
  book: "M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14",
  folder: "M2 5h8l2 3h10v12H2z",
};
function icon(btn, key) {
  btn.insertAdjacentHTML(
    "afterbegin",
    '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      icons[key] +
      '"/></svg>',
  );
  if (btn.title) btn.setAttribute("aria-label", btn.title);
}
document
  .querySelectorAll("[data-icon]")
  .forEach((e) => icon(e, e.dataset.icon));
const query = $("#query"),
  note = $("#note"),
  results = $("#results"),
  matches = $("#matches"),
  mobile = matchMedia("(max-width:900px)");
const worker = new Worker("./search.js?v=6", { type: "module" });
let docs = [],
  lookup = new Map(),
  groups = new Map(),
  current,
  ready = false,
  ask = false,
  serial = 0,
  timer;
const variants = {
  subclasses: "subclass",
  clan: "clans",
  color: "colors",
  trains: "train",
  campaign: "campaigns",
  corpse: "corpses",
  gqrules: "gq rules",
  newbie: "newhelp",
};
const key = (s) => s.trim().toLowerCase(),
  hash = (h) => "#/" + encodeURIComponent(key(h.a[0])),
  plain = (b) => b.replace(/<(?:r|\d+,\d+,\d+)>/g, "");
const menu = (open) => {
  document.body.classList.toggle("open", open);
  $("#veil").hidden = !open;
};
$("#menu").onclick = () =>
  mobile.matches ? menu(true) : document.body.classList.toggle("collapsed");
$("#close").onclick = $("#veil").onclick = () => menu(false);
mobile.onchange = () => menu(false);
const root = document.documentElement;
root.dataset.theme = prefs.getItem("help-theme") || "dark";
$("#theme").onclick = () =>
  prefs.setItem(
    "help-theme",
    (root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark"),
  );
const terminal = $("#terminal");
const columns = $("#columns");
columns.textContent = "0".repeat(80);
for (const rule of terminal.querySelectorAll(".rule"))
  rule.textContent = "-".repeat(76);

// Measure the actual monospace font. Size from a fixed reference so shrinking
// the terminal can't feed back into its next measurement.
function fitColumns() {
  if (!root.classList.contains("fit")) return;
  const available = $("#body").getBoundingClientRect().width;
  const reference = columns.getBoundingClientRect().width;
  if (available && reference)
    terminal.style.setProperty(
      "--fit-size",
      (15 * (available - 2)) / reference + "px",
    );
}
const sizeObserver = new ResizeObserver(fitColumns);
sizeObserver.observe(terminal);
sizeObserver.observe(columns);

function setLayout(mode) {
  for (const id of ["wrap", "fit"]) {
    root.classList.toggle(id, mode === id);
    $("#" + id).setAttribute("aria-pressed", mode === id);
  }
  if (current) paint(current);
  fitColumns();
}
setLayout(
  prefs.getItem("help-layout") ||
    (prefs.getItem("help-wrap") === "false" ? "scroll" : "wrap"),
);
for (const id of ["wrap", "fit"]) {
  $("#" + id).onclick = () => {
    const mode = root.classList.contains(id) ? "scroll" : id;
    setLayout(mode);
    prefs.setItem("help-layout", mode);
  };
}
matchMedia("(width < 800px)").onchange = () => {
  if (current && root.classList.contains("wrap")) paint(current);
};
$("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText(location.href);
    note.textContent = "Link copied";
    setTimeout(() => {
      if (note.textContent === "Link copied") note.textContent = "";
    }, 1700);
  } catch {
    prompt("Copy this link", location.href);
  }
};
$("#back").onclick = () => history.back();
$("#next").onclick = () => history.forward();
matchMedia("(max-width:799px)").onchange = () => {
  if (current) paint(current);
};
function closeResults() {
  serial++;
  worker.postMessage({ id: serial });
  clearTimeout(timer);
  results.hidden = true;
  note.textContent = "";
  highlight(current?.c);
}
$("#dismiss").onclick = closeResults;
function highlight(c) {
  document
    .querySelectorAll("nav button")
    .forEach((b) => b.classList.toggle("active", b.dataset.cat === c));
}
function browse(c) {
  closeResults();
  menu(false);
  query.value = "";
  highlight(c);
  show(groups.get(c), c || "All helpfiles");
  window.scrollTo(0, 0);
}
let lastMeta = {};
function show(ids, label, meta = {}) {
  matches.classList.toggle("answers", !!meta.snippets);

  results.hidden = false;
  matches.replaceChildren();
  matches.scrollTop = 0;
  $("#count").textContent = label + " · " + ids.length.toLocaleString("en-US");
  if (!ids.length) {
    $("#count").textContent = "No matches. Try a shorter keyword or Ask.";
    return;
  }
  let pos = 0;
  function more() {
    for (const i of ids.slice(pos, pos + 50)) {
      const h = docs[i],
        a = el("a", ""),
        s = plain(h.b).replace(/\s+/g, " ").trim();
      const term = query.value
        .toLowerCase()
        .split(/\s+/)
        .sort((a, b) => b.length - a.length)
        .find((t) => s.toLowerCase().includes(t));
      let start = term ? Math.max(0, s.toLowerCase().indexOf(term) - 32) : 0;
      const offset = meta.snippets?.[i];
      if (offset != null) {
        const near = s.lastIndexOf(". ", offset);
        if (offset > 0)
          start =
            near >= 0 && offset - near < 60
              ? near + 2
              : Math.max(0, offset - 22);
        if (start > 0 && s[start - 1] !== " ")
          start = s.lastIndexOf(" ", start) + 1;
      }
      a.href = hash(h);
      a.append(
        el("span", h.c),
        el("strong", h.a[0]),
        el("p", (start ? "…" : "") + s.slice(start, start + 180)),
      );
      a.onclick = () => {
        closeResults();
        window.scrollTo(0, 0);
      };
      matches.append(a);
    }
    pos += 50;
  }
  more();
  matches.onscroll = () => {
    if (
      pos < ids.length &&
      matches.scrollTop + matches.clientHeight > matches.scrollHeight - 120
    )
      more();
  };
}
function render() {
  closeResults();
  let t;
  try {
    t = key(decodeURIComponent(location.hash.replace(/^#\/?/, "")));
  } catch {
    t = "";
  }
  current = lookup.get(t || "newguide-classes");
  $("article").hidden = !current;
  if (!current) {
    note.textContent = "This topic is missing from the archive.";
    query.value = t;
    search();
    return;
  }
  const h = current;
  if (location.hash !== hash(h))
    history.replaceState(history.state, "", hash(h));
  const n = history.state?.step ?? 0;
  $("#back").disabled = n === 0;
  $("#next").disabled = n >= Number(session.getItem("help-top") || 0);
  document.title = h.a[0] + " · Aardwolf Help";
  highlight(h.c);
  $("#crumb").textContent = h.c;
  $("#cmd").textContent = "help " + h.a[0];
  $("#names").textContent = h.a.join(" · ");
  $("#date").textContent = h.u;
  $("#category").textContent = h.c;
  $("#category").onclick = () => browse(h.c);
  const links = $("#links");
  links.replaceChildren();
  h.r
    .flatMap(
      (r) =>
        ({
          "subclasses guilds": ["Subclasses", "Guilds"],
          "classes subclass": ["Classes", "Subclass"],
        })[key(r)] || [r],
    )
    .forEach((r, i) => {
      const hit = lookup.get(key(r)),
        l = el(hit ? "a" : "span", r);
      if (hit) l.href = hash(hit);
      else l.title = "Not in this snapshot";
      if (i) links.append(", ");
      links.append(l);
    });
  if (!h.r.length) links.textContent = "—";
  paint(h);
  window.scrollTo(0, 0);
  menu(false);
}
// Match the visible text once per article. Longer alternatives win at the
// same starting position, even when a color reset splits the phrase.
let topicPattern;
function buildTopicPattern() {
  const alternatives = [...lookup.keys()]
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((name) =>
      name
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
        .replace(/ +/g, "(?:[ \\t]*\\n[ \\t]*|[ \\t]+)"),
    );
  const boundary = "[\\p{L}\\p{N}_-]";
  return new RegExp(
    String.raw`(?:https?://|www\.)\S+|[^\s@]+@[^\s@]+|(?<!${boundary})(${alternatives.join("|")})(?!${boundary})`,
    "giu",
  );
}
const ambiguous = new Set(
  "from me who where none help p x get give take keep".split(" "),
);
const inlineButton = $("#inline");
inlineButton.setAttribute(
  "aria-pressed",
  prefs.getItem("help-inline") !== "off",
);
inlineButton.onclick = () => {
  const enabled = inlineButton.getAttribute("aria-pressed") !== "true";
  prefs.setItem("help-inline", enabled ? "on" : "off");
  inlineButton.setAttribute("aria-pressed", enabled);
  if (current) paint(current);
};
function renderBody(pre, body, h) {
  const text = plain(body);
  const tags = body.matchAll(/<(?:r|\d+,\d+,\d+)>/g);
  let tag = tags.next().value,
    removed = 0,
    offset = 0,
    color = "";
  // Advance both the RGB and the link ranges against the same plain-text offsets.
  function emit(end, parent = pre) {
    while (offset < end) {
      if (tag && tag.index - removed === offset) {
        color = tag[0] === "<r>" ? "" : "rgb(" + tag[0].slice(1, -1) + ")";
        removed += tag[0].length;
        tag = tags.next().value;
        continue;
      }
      const until = tag ? Math.min(end, tag.index - removed) : end;
      const piece = text.slice(offset, until);
      offset = until;
      if (color) {
        const span = el("span", piece);
        span.style.color = color;
        parent.append(span);
      } else parent.append(piece);
    }
  }
  if (inlineButton.getAttribute("aria-pressed") === "true") {
    topicPattern ??= buildTopicPattern();
    for (const m of text.matchAll(topicPattern)) {
      if (!m[1]) continue;
      const term = key(m[1].replace(/\s+/g, " "));
      const target = lookup.get(term);
      if (!target || target === h) continue;
      if (
        ambiguous.has(term) &&
        !/(?:\bhelp\s+['"]?|['"`])$/i.test(
          text.slice(Math.max(0, m.index - 12), m.index),
        )
      )
        continue;
      emit(m.index);
      const link = document.createElement("a");
      link.href = hash(target);
      link.title = "Help: " + target.a[0];
      pre.append(link);
      emit(m.index + m[1].length, link);
    }
  }
  emit(text.length);
}

function paint(h) {
  const pre = $("#body");
  pre.replaceChildren();

  let body = h.b;
  // Join hard-wrapped prose on narrow screens. Preserve indented tables and diagrams.
  if (root.classList.contains("wrap") && innerWidth < 800) {
    const lines = body.split("\n");
    body = lines
      .map((l, i) => {
        const next = plain(lines[i + 1] || ""),
          t = plain(l);
        return (
          l +
          (i === lines.length - 1
            ? ""
            : t.length >= 55 &&
                /^[a-zA-Z"']/.test(t) &&
                !/   +\S/.test(t) &&
                /^[a-zA-Z"']/.test(next)
              ? " "
              : "\n")
        );
      })
      .join("");
  }
  renderBody(pre, body, h);
  pre.scrollLeft = 0;
}
document.addEventListener("click", (e) => {
  const a = e.target.closest('a[href^="#/"]');
  if (!a || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  if (location.hash !== a.hash) {
    const step = (history.state?.step ?? 0) + 1;
    history.pushState({ step }, "", a.hash);
    session.setItem("help-top", step);
  }
  render();
});
window.addEventListener("popstate", () => {
  if (docs.length) render();
});
function search() {
  clearTimeout(timer);
  const q = query.value.trim();
  serial++;
  worker.postMessage({ id: serial });
  if (q.length > 480) {
    results.hidden = true;
    note.textContent =
      "Search accepts up to 480 characters. Shorten your question.";
    return;
  }
  if (!q) {
    closeResults();
    return;
  }
  submitted = serial;
  if (!ready) {
    note.textContent = "Preparing search…";
    return;
  }
  worker.postMessage({ q, id: serial, ask });
}
function mode(on) {
  ask = on;
  $("#go").hidden = !on;
  $("#ask").setAttribute("aria-pressed", ask);
  query.placeholder = ask
    ? "Ask the helpfiles a question…"
    : "Search helpfiles…";
  closeResults();
  query.focus();
  if (!ask) search();
  if (ask)
    note.textContent =
      "Press Enter to rank helpfiles on this device. First use downloads the model and runtime (about 57 MB).";
}
$("#ask").onclick = () => mode(!ask);
query.oninput = () => {
  clearTimeout(timer);
  serial++;
  worker.postMessage({ id: serial });
  if (!query.value) closeResults();
  else if (!ask) timer = setTimeout(search, 100);
  else {
    results.hidden = true;
    note.textContent = "Press Enter to ask.";
  }
};
query.onfocus = () => {
  if (query.value && !ask) search();
  else if (query.value && ask && results.hidden && query.value === lastQ)
    show(lastHits, "Suggested helpfiles", lastMeta);
};
$("#form").onsubmit = (e) => {
  e.preventDefault();
  search();
  query.blur();
};
document.onkeydown = (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
    e.preventDefault();
    menu(false);
    query.focus();
    query.select();
  }
  if (e.key === "Escape") {
    menu(false);
    closeResults();
    query.blur();
  }
  if (
    !results.hidden &&
    e.key === "ArrowDown" &&
    (e.target === query || matches.contains(e.target))
  ) {
    e.preventDefault();
    (e.target === query ? matches.firstChild : e.target.nextSibling)?.focus();
  }
  if (e.key === "ArrowUp" && matches.contains(e.target)) {
    e.preventDefault();
    (e.target.previousSibling || query).focus();
  }
};
worker.onerror = () =>
  (note.textContent = "Search unavailable. Browse the categories or reload.");
let lastQ = "",
  lastHits = [];
worker.onmessage = ({ data: m }) => {
  if (m.error) return worker.onerror();
  if (m.ready) {
    ready = true;
    if (query.value && (!ask || submitted === serial)) search();
    else note.textContent = "";
    return;
  }
  if (m.id !== serial) return;
  note.textContent = m.loading
    ? "Loading on-device search… Showing text matches first."
    : m.failed
      ? "Could not load the model. Showing text matches."
      : m.semantic
        ? "Ranked by passages, keywords and game mechanics."
        : "";
  if (m.semantic) {
    lastQ = query.value;
    lastMeta = m;
    lastHits = m.hits;
  }
  const exact = lookup.get(key(query.value)),
    ids = new Set(m.hits);
  if (exact) {
    ids.delete(exact.i);
    const ordered = [exact.i, ...ids];
    if (m.semantic) lastHits = ordered;
    show(ordered, "Matches", m);
  } else show(m.hits, m.semantic ? "Suggested helpfiles" : "Matches", m);
};
async function start() {
  const response = await fetch("help.gz?v=59f7b0d6");
  const bytes = new Uint8Array(await response.arrayBuffer());
  const stream = new Blob([bytes]).stream();
  docs = await new Response(
    bytes[0] === 31
      ? stream.pipeThrough(new DecompressionStream("gzip"))
      : stream,
  ).json();
  worker.postMessage({ rows: docs });
  groups.set("", []);
  docs.forEach((h, i) => {
    h.i = i;
    for (const a of h.a) if (!lookup.has(key(a))) lookup.set(key(a), h);
    if (!groups.has(h.c)) groups.set(h.c, []);
    groups.get(h.c).push(i);
    groups.get("").push(i);
  });
  docs.forEach((h) => lookup.set(key(h.a[0]), h));
  for (const h of docs)
    for (const alias of h.x || []) {
      if (!lookup.has(key(alias))) lookup.set(key(alias), h);
    }
  for (const [v, k] of Object.entries(variants))
    if (!lookup.has(v) && lookup.has(k)) lookup.set(v, lookup.get(k));
  for (const c of [...groups.keys()].sort()) {
    const ids = groups.get(c);
    ids.sort((a, b) => docs[a].a[0].localeCompare(docs[b].a[0]));
    const btn = c ? el("button", c) : $("#all");
    if (c) {
      icon(btn, "folder");
      btn.append(el("small", ""));
      $("#cats").append(btn);
    }
    btn.querySelector("small").textContent = ids.length.toLocaleString("en-US");
    btn.dataset.cat = c;
    btn.onclick = () => browse(c);
  }
  if (!history.state) session.setItem("help-top", 0);
  render();
}
start().catch((e) => {
  console.error(e);
  note.textContent =
    "Unable to load the archive. Refresh in a current browser.";
});
