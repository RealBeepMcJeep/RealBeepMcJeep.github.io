# Aardwolf Help

Unofficial static help reader for Aardwolf MUD. Game text belongs to Aardwolf and its authors. The in-game help is authoritative. This snapshot includes only help keywords (including confirmed redirects), categories, related topics, update dates and bodies. No Atlas database is served.

Serve this directory over HTTP or HTTPS. Use Ctrl/Cmd K to search, select Ask and press Enter for local semantic ranking, and use the wrap control to preserve exact lines on small screens. Gray related topics have no known target in this snapshot.

The worker builds a transient SQLite FTS5 index with Porter stemming, prefix matching and BM25 title weighting. SQLite WASM comes from @sqlite.org/sqlite-wasm 3.55.0-build1 (browser module bundled with esbuild, license included). Ask downloads Transformers.js 3.8.1 and ONNX Runtime from jsDelivr and Xenova/all-MiniLM-L6-v2 q8 from Hugging Face. Queries stay in the browser. Each vector represents the topic aliases and up to 1,050 leading characters. Full-text retrieval covers the entire body. Scores combine cosine and lexical ranks with weighted reciprocal rank fusion. No text generation.

To refresh, work outside the public repository. Run python3 export.py /path/to/atlas.sqlite from a staging directory containing these scripts. Review all exported content for public suitability. Install @huggingface/transformers@3.8.1 in staging, then run node embed.mjs. Publish help.gz and vectors.bin together. Never commit the input database or model cache.
