"""Local CPU benchmark. The only network step is optional model download."""

import argparse, csv, gzip, json, hashlib, math, os, subprocess, urllib.request
from pathlib import Path
import numpy as np
from index import build

here = Path(__file__).resolve().parent
os.chdir(here)
cache = Path(".cache")
out = Path("output")


def sha(data):
    return hashlib.sha256(data).hexdigest()


def read(path):
    return json.loads(Path(path).read_text(encoding="utf8"))


def save(path, data):
    path.write_text(json.dumps(data, separators=(",", ":")), encoding="utf8")


def write(name, header, rows):
    with (out / name).open("w", encoding="utf8", newline="") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(header)
        w.writerows(rows)


def validate(data, docs):
    qs = data["questions"]
    assert data["question_count"] == len(qs) > 0 and data["review_status"] == "approved"
    assert data["corpus"]["helpfiles"] == len(docs)
    assert len(set(q["id"] for q in qs)) == len(qs)
    ids = {h["a"][0]: i for i, h in enumerate(docs)}
    assert len(ids) == len(docs)
    targets = []
    for q in qs:
        assert (
            q["review_status"] == "approved"
            and q["canonical_answer"].strip()
            and q["question"].strip()
        ), q["id"]
        pages = q["ranked_pages"]
        assert [p["rank"] for p in pages] == list(range(1, 11))
        tiers = [
            ["direct", "supporting", "context"].index(p["relevance"]) for p in pages
        ]
        assert tiers == sorted(tiers) and tiers[0] == 0, q["id"]
        titles = [ids[p["title"]] for p in pages]
        assert len(set(titles)) == 10
        targets.append(
            dict(pages=titles, direct=tiers.count(0), useful=10 - tiers.count(2))
        )
    return targets


def prepare(model, directory, download):
    folder = directory / model["repo"]
    for f, digest in model["files"].items():
        path = folder / f
        if not path.exists() and download:
            path.parent.mkdir(parents=True, exist_ok=True)
            url = (
                "https://huggingface.co/"
                + model["repo"]
                + "/resolve/"
                + model.get("revision", "main")
                + "/"
                + f
            )
            with urllib.request.urlopen(url, timeout=180) as response:
                payload = response.read()
            if sha(payload) != digest:
                raise ValueError("Unexpected download " + url)
            path.write_bytes(payload)
        if not path.exists():
            raise FileNotFoundError(f"{path} missing. Use --download or --models-dir")
        if sha(path.read_bytes()) != digest:
            raise ValueError("Check model file " + str(path))
    return folder


def index_path(model, corpus, cap):
    key = sha(
        Path("index.py").read_bytes()
        + json.dumps([model, corpus, cap], sort_keys=True).encode()
    )
    return cache / key


def run_model(model, docs, corpus, caps, queries, args):
    folder = prepare(model, args.models_dir, args.download)
    print(model["name"], flush=True)
    paths = {}
    for cap in caps:
        path = index_path(model, corpus, cap)
        if (
            not path.with_suffix(".json").exists()
            or not path.with_suffix(".bin").exists()
        ):
            build(model, docs, folder, cap, path)
        paths[cap] = str(path)
    job = cache / "job.json"
    save(job, dict(model=model, questions=queries))
    queryfile = cache / (
        sha(job.read_bytes() + Path("embed.mjs").read_bytes()) + ".json"
    )
    if args.retime or not queryfile.exists():
        subprocess.run(
            ["node", "embed.mjs", str(args.models_dir.resolve()), job, queryfile],
            check=True,
        )
    t = read(queryfile)
    times = t["times"]
    assert len(times) == len(queries)
    warm = np.percentile(times[1:], [50, 95]) if len(times) > 1 else ["", ""]
    perf = [
        model["name"],
        (folder / "onnx/model_quantized.onnx").stat().st_size,
        t["ready"],
        times[0],
        *warm,
        t["peakKiB"] / 1024,
    ]
    return dict(id=model["id"], queries=str(queryfile), indices=paths), perf


def metrics(h, l):
    ref = h["pages"]
    d = h["direct"]
    u = h["useful"]
    assert (
        len(ref) == len(set(ref)) == 10
        and 0 < d <= u <= 10
        and len(l) == len(set(l)) <= 10
    )
    pos = {v: j for j, v in enumerate(ref)}
    r = [pos.get(t, 10) for t in l]

    def dcg(ranks, k, graded):
        return sum(
            ((3 if t < d else 1) if graded else (11 - t) * (2 if t < d else 1))
            / math.log2(j + 2)
            for j, t in enumerate(ranks[:k])
            if t < u
        )

    def nd(k, gr):
        return dcg(r, k, gr) / dcg(list(range(10)), k, gr)

    return [
        int(r[0] == 0) if r else 0,
        int(any(t < d for t in r[:1])),
        int(any(t < d for t in r[:5])),
        sum(t < u for t in r[:5]) / 5,
        nd(5, True),
        nd(10, True),
        nd(10, False),
        sum(t < 10 for t in r) / 10,
        next((1 / (j + 1) for j, t in enumerate(r) if t < d), 0),
    ]


names = [
    "exact_first",
    "direct_first",
    "direct_hit5",
    "precision5",
    "ndcg5",
    "ndcg10",
    "ordered_ndcg10",
    "overlap10",
    "mrr10",
]


def fingerprint():
    return {
        p: sha(Path(p).read_bytes())
        for p in [
            "matrix.json",
            "questions.json",
            "../../aardhelp/help.gz",
            "../../aardhelp/search.js",
            "index.py",
            "rank.cjs",
            "embed.mjs",
            "run.py",
        ]
    }


def report(data, docs, targets, models, perf, ranked, grid, inputs):
    qs = data["questions"]
    rows = []
    groups = {"All": list(range(len(qs)))}
    for j, q in enumerate(qs):
        groups.setdefault("batch/" + q["batch"], []).append(j)
    by_model = {m["id"]: m for m in models}
    for key, lists in ranked["results"].items():
        assert len(lists) == len(qs)
        values = np.array([metrics(t, l) for t, l in zip(targets, lists)])
        info = [key, key] + [""] * 9
        if "-" in key:
            model, cap, mode = key.split("-", 2)
            tag = model + "-" + cap
            m = by_model[int(model)]
            size = Path(m["indices"][int(cap)] + ".bin").stat().st_size
            ms = np.median(ranked["timings"][tag]) if mode == "Ask" else ""
            info = [key, perf[int(model)][0], cap, *perf[int(model)][1:], size, ms]
        for group, indices in groups.items():
            v = values[indices]
            rows.append(
                [
                    *info,
                    group,
                    len(indices),
                    *v[:, :3].sum(0).astype(int),
                    *v[:, 3:].mean(0),
                ]
            )
    header = [
        "config",
        "model",
        "tokens",
        "weights_bytes",
        "load_ms",
        "first_ms",
        "warm_median_ms",
        "warm_p95_ms",
        "node_peak_rss_mib",
        "index_bytes",
        "ask_rank_median_ms",
        "group",
        "n",
        "exact_first",
        "direct_first",
        "direct_top5",
        *names[3:],
    ]
    rows = [
        [round(float(x), 6) if isinstance(x, (float, np.floating)) else x for x in r]
        for r in rows
    ]
    query_times = {i: read(m["queries"])["times"] for i, m in by_model.items()}
    header += [
        "ask_lexical_interim_median_ms",
        "ask_total_compute_warm_median_ms",
        "ask_total_compute_warm_p95_ms",
    ]
    for row in rows:
        if row[0].endswith("-Ask"):
            model, cap, _ = row[0].split("-")
            ii = groups[row[11]]
            warm = [i for i in ii if i != 0]
            lexical = np.asarray(ranked["lexicalMs"])
            times = query_times[int(model)]
            total = lexical + np.asarray(ranked["timings"][model + "-" + cap]) + times
            row.extend(
                [
                    round(float(np.median(lexical[ii])), 4),
                    *(
                        [
                            round(float(v), 4)
                            for v in np.percentile(total[warm], [50, 95])
                        ]
                        if warm
                        else ["", ""]
                    ),
                ]
            )
        else:
            row.extend(["", "", ""])
    assert fingerprint() == inputs, "Benchmark inputs changed during run"
    assert all(len(r) == len(header) for r in rows)
    write("scores.csv", header, rows)
    write("grid.csv", header, [r for r in rows if r[11] == "All"])
    write(
        "comparison.csv",
        header,
        [
            r
            for r in rows
            if r[11] == "All" and ("-" not in r[0] or r[0].endswith("-Ask"))
        ],
    )
    save(
        out / "rankings.json",
        dict(
            help_titles=[h["a"][0] for h in docs],
            question_ids=[q["id"] for q in qs],
            results=ranked["results"],
        ),
    )
    save(
        out / "run.json",
        dict(
            grid=grid,
            model_ids=list(by_model),
            input_sha256=inputs,
        ),
    )
    print(len(qs), "questions x", len(ranked["results"]), "configurations")


def main():
    if not __debug__:
        raise RuntimeError("Do not disable validation via -O")
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--models-dir", type=Path, default=cache / "models")
    p.add_argument("--download", action="store_true")
    p.add_argument(
        "--retime",
        action="store_true",
        help="Recompute even cached query embeddings and timings",
    )
    p.add_argument("--models", type=int, nargs="+")
    p.add_argument("--tokens", type=int, nargs="+")
    p.add_argument("--validate", action="store_true")
    p.add_argument(
        "--check-baseline",
        action="store_true",
        help="Check overlapping top tens against the original benchmark",
    )
    args = p.parse_args()
    inputs = fingerprint()
    data = read("questions.json")
    corpus = Path("../../aardhelp/help.gz").read_bytes()
    assert (
        sha(corpus) == data["corpus"]["sha256"]
    ), "Review judgments against the changed help corpus first"
    docs = json.loads(gzip.decompress(corpus))
    targets = validate(data, docs)
    grid = read("matrix.json")
    models = grid.pop("models")
    ids = [m["id"] for m in models]
    assert len(ids) == len(set(ids)) and all(isinstance(i, int) and i >= 0 for i in ids)
    assert set(grid["pooling"]) <= {"best", "blend"} and all(
        x > 0 for x in grid["k"] + grid["weights"]
    )
    assert all(m["pooling"] in ("cls", "mean") for m in models)
    if args.models:
        assert set(args.models) <= set(ids)
    if args.tokens:
        grid["tokens"] = args.tokens
    assert all(1 <= cap <= 512 for cap in grid["tokens"])
    print(
        "Validated",
        len(targets),
        "approved questions and",
        len(docs),
        "helpfiles",
        flush=True,
    )
    if args.validate:
        return
    cache.mkdir(exist_ok=True)
    out.mkdir(exist_ok=True)
    queries = [q["question"] for q in data["questions"]]
    jobs = []
    perf = {}
    for m in models:
        if args.models and m["id"] not in args.models:
            continue
        job, perf[m["id"]] = run_model(
            m, docs, sha(corpus), grid["tokens"], queries, args
        )
        jobs.append(job)
    save(
        cache / "rank.json",
        dict(questions=queries, models=jobs, grid=grid, output=str(cache / "raw.json")),
    )
    subprocess.run(["node", "rank.cjs", cache / "rank.json"], check=True)
    report(data, docs, targets, jobs, perf, read(cache / "raw.json"), grid, inputs)

    if args.check_baseline:
        before = read("rankings.json")
        after = read(out / "rankings.json")
        assert (
            after["question_ids"][: len(before["question_ids"])]
            == before["question_ids"]
        )
        matches = 0
        for k, lists in before["results"].items():
            if k not in after["results"]:
                continue
            for j, (a, b) in enumerate(zip(lists, after["results"][k])):
                assert [before["help_titles"][i] for i in a] == [
                    after["help_titles"][i] for i in b
                ], (k, after["question_ids"][j])
                matches += 1
        assert matches
        print(f"Verified {matches} ordered top tens against rankings.json")


if __name__ == "__main__":
    main()
