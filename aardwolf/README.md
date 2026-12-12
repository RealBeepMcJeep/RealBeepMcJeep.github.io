# Aardwolf Help

Unofficial static help reader for Aardwolf MUD. Game text belongs to Aardwolf and its authors. The in-game help is authoritative. This snapshot includes only help keywords (including confirmed redirects), categories, related topics, update dates and bodies. No Atlas database is served.

Serve this directory over HTTP or HTTPS. Use Ctrl/Cmd K to search, select Ask and press Enter for local semantic ranking, and use the wrap control to preserve exact lines on small screens. Gray related topics have no known target in this snapshot.

The worker builds a transient SQLite FTS5 index with Porter stemming, prefix matching and BM25 title weighting. SQLite WASM comes from @sqlite.org/sqlite-wasm 3.55.0-build1 (browser module bundled with esbuild, license included). Ask downloads Transformers.js 3.8.1 and ONNX Runtime from jsDelivr and Xenova/all-MiniLM-L6-v2 q8 from Hugging Face. Queries stay in the browser. Overlapping passages cover the full text. Each helpfile takes its best passage score. Weighted reciprocal rank fusion combines cosine and lexical ranks, then domain rules favor action-specific evidence such as prices and protective flags. The underlined U toggles gray links in the body. See the [TP spending guide](trivia-points.md) for purchases and fees. No text generation.

To refresh, work outside the public repository. Run python3 export.py /path/to/atlas.sqlite from a staging directory containing these scripts. Review all exported content for public suitability. Install @huggingface/transformers@3.8.1 in staging, then run node embed.mjs. Publish help.gz and passages.bin together. The legacy vectors.bin supports cached older readers. Never commit the input database or model cache.
