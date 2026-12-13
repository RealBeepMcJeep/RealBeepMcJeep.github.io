# Aardhelp retrieval benchmark

[Comparison](comparison.csv) joins accuracy, index size and Node WASM timings for the current Ask algorithm across encoders and token budgets. [Chromium](chromium.csv) measures query encoding in a browser worker. [Grid](grid.csv) includes the ablations and tuning runs. [Questions](questions.json) contains the reviewed answers and labels. The site loads none of these files.

## How to read the results

- `exact_first` counts the questions where the first hit was the reviewer's first choice. `direct_first` and `direct_top5` count any directly answering page at rank one and within five, respectively. Divide counts by `n` for rates.
- `ordered_ndcg10` scores the ordered top ten on a 0–1 scale, giving earlier hits more credit. For target position r from 1 to 10, gain is 12 minus r, doubled for direct answers. Context and unlisted pages get zero. See [metric definitions](protocol.json). Retrieval quality does not measure the truth of the written answer.
- The first two rows isolate FTS5 BM25 and the lexical rules. `Ask` uses the site's worker scoring, including domain rules. `dense` uses only the best passage. `hybrid` fuses the top 60 from each of BM25 and dense search without domain rules.
- Other keys encode model ID, token limit, best or blended passage scoring, dense rank constant and dense weight. Blend weights the two best passages 75/25 and uses the only passage if there is just one. There are 720 tuning rows plus 72 comparison rows and two lexical baselines. Each Ask baseline also occurs in the grid. The runner checks that those rankings agree.
- These are development and regression scores. The question set repeats topics, some rules were designed after seeing questions, and maximizing over configurations introduces selection bias. Reserve new topics before tuning for a generalization test. The original [results](results.csv), [performance](performance.csv), [tuning](tuning.csv), [rankings](rankings.json) and experimental patch are a separate historical snapshot. The patch adds recovery-specific rules and is excluded here.

## Reproduce

Use Node 24 with SQLite FTS5 and Python 3.11+ in this directory. Run in a virtual environment. The only game input is the reviewed public help export.

```sh
python -m pip install -r requirements.txt
npm install --ignore-scripts
python run.py --validate
python run.py --download --retime --check-baseline
```

The first run downloads the model assets listed in [matrix.json](matrix.json) and verifies their SHA-256 digests. Alternatively, use `--models-dir /path/to/models` with one subdirectory per repository ID. A changed upstream file fails verification. Supply the pinned files or update hashes after review. Subsequent runs can omit `--download`.

```sh
python run.py --models 0 2 --tokens 128 192 256
python run.py
```

Results are written to `output/`. The scripts never deploy. `scores.csv` includes per-batch results. `rankings.json` stores the returned top tens as indices into its own title list. `run.json` records inputs. Cache keys include the corpus, encoder configuration, chunk size and index code for passages, and the question set, encoder and embedding code for queries. Use `--retime` for fresh query timing. Clear the local cache after dependency changes. Run one benchmark at a time.

For Linux Chromium profiling after a run, use the same model directory. The profiler serves only allowlisted assets on loopback, runs a fresh browser per encoder, and checks all query vectors against the Node run.

```sh
python -m pip install playwright==1.62.0 psutil==7.2.2
python -m playwright install chromium
python browser.py
```

Both paths use single-thread WASM. The browser report gives the first query after model initialization, then median and p95 of the remaining queries. Peak memory is sampled process-tree PSS growth from an empty page at roughly 70 ms intervals. Node peak RSS measures the whole embedding process. Node Ask compute estimates sum the measured lexical search and interim ranking, embedding and final vector ranking for each query. This excludes display, network, initialization and worker messaging. These are desktop Linux measurements.

## Extend

1. After review, append a question to `questions.json` with a unique ID, batch, approved status, canonical answer and ten distinct primary titles ranked in direct, supporting and context order. Update `question_count`. Keep unapproved proposals separate. The runner validates the export hash and titles. For a new export, recheck labels before updating the corpus metadata.
2. Edit the grid in `matrix.json` or select a subset with the CLI. To add a compatible Q8 encoder, supply a unique integer ID, file digests, repository, prefixes, centering and pooling. The current adapters expect BERT-style int64 inputs, zero padding and token embeddings. Different architectures need adapter changes.
3. Use `--check-baseline` to verify existing top tens against the original snapshot when search behavior should be unchanged. Intentional retrieval changes should be evaluated separately. The runner reuses the current search worker's ranking functions, and the benchmark grid implements that worker's current fusion formula. Check both when changing the worker.
