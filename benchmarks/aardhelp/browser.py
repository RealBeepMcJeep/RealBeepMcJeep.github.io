"""Optional Linux Chromium measurement and equivalence check after run.py."""

import csv, threading, argparse, psutil, mimetypes, time, shutil
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright
from run import read, write, prepare, here, out, cache, np, Path, sha


def measure(engine, model, job, files, exe):
    class Local(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            path = self.path.split("?")[0]
            if path == "/":
                self.send_response(200)
                self.send_header("Content-Type", "text/html")
                self.end_headers()
                self.wfile.write(b"<!DOCTYPE html><title>Aardhelp test</title>")
            elif path in files:
                file = files[path]
                self.send_response(200)
                self.send_header(
                    "Content-Type",
                    (
                        "text/javascript"
                        if file.suffix in (".mjs", ".js")
                        else mimetypes.guess_type(path)[0] or "application/octet-stream"
                    ),
                )
                self.send_header("Content-Length", str(file.stat().st_size))
                self.end_headers()
                with file.open("rb") as f:
                    shutil.copyfileobj(f, self.wfile)
            else:
                self.send_error(404)

    def memory():
        total = 0
        for child in psutil.Process().children(recursive=True):
            try:
                if "node" not in child.name():
                    total += child.memory_full_info().pss
            except psutil.NoSuchProcess:
                pass
        return total

    with ThreadingHTTPServer(("127.0.0.1", 0), Local) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = engine.launch(
            executable_path=exe,
            args=[
                "--disable-background-networking",
                "--disable-component-update",
                "--disable-sync",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1",
            ],
        )
        try:
            page = browser.new_page()
            page.goto("http://127.0.0.1:%s/" % server.server_port)
            time.sleep(0.25)
            base = memory()
            samples = [base]
            stop = threading.Event()

            def sample():
                while not stop.wait(0.07):
                    samples.append(memory())

            t = threading.Thread(target=sample, daemon=True)
            t.start()
            try:
                data = page.evaluate(
                    """job=>new Promise((resolve,reject)=>{
     const w=new Worker('/browser.mjs',{type:'module'});
     w.onerror=e=>reject(Error(e.message));
     w.onmessage=e=>resolve(e.data);
     w.postMessage(job);
    })""",
                    dict(model=model, questions=job["questions"]),
                )
            finally:
                stop.set()
                t.join()
            if "error" in data:
                raise ValueError(data["error"])
            return data, browser.version, (max(samples) - base) / 1048576
        finally:
            browser.close()
            server.shutdown()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--models-dir", type=Path, default=cache / "models")
    parser.add_argument("--executable")
    parser.add_argument(
        "--dist", type=Path, default=Path("node_modules/@huggingface/transformers/dist")
    )
    args = parser.parse_args()
    for path, digest in read(out / "run.json")["input_sha256"].items():
        assert sha(Path(path).read_bytes()) == digest, "Re-run run.py before profiling"
    job = read(cache / "rank.json")
    assert job["questions"] == [
        q["question"] for q in read("questions.json")["questions"]
    ]
    models = {m["id"]: m for m in read("matrix.json")["models"]}
    results = []
    with sync_playwright() as p:
        for spec in job["models"]:
            m = models[spec["id"]]
            folder = prepare(m, args.models_dir, False)
            files = {"/browser.mjs": here / "browser.mjs"}
            for f in m["files"]:
                files["/models/" + m["repo"] + "/" + f] = folder / f
            for f in (
                "transformers.min.js",
                "ort-wasm-simd-threaded.jsep.mjs",
                "ort-wasm-simd-threaded.jsep.wasm",
            ):
                files["/dist/" + f] = args.dist / f
            browser, version, delta = measure(
                p.chromium, m, job, files, args.executable
            )
            v = np.asarray(browser["vectors"])
            ref = np.asarray(read(spec["queries"])["vectors"])
            cos = (v * ref).sum(1) / (
                np.linalg.norm(v, axis=1) * np.linalg.norm(ref, axis=1)
            )
            assert cos.min() > 0.99999, (m["name"], cos.min())
            times = browser["times"]
            results.append(
                [
                    m["id"],
                    m["name"],
                    version,
                    len(times),
                    times[0],
                    *np.percentile(times[1:], [50, 95]),
                    round(delta, 2),
                    cos.min(),
                ]
            )
            print(results[-1], flush=True)
    combined(results)


def combined(results):
    """Join shared browser measurements to each matched Ask accuracy row."""
    by_model = {int(r[0]): r for r in results}
    header = [
        "config",
        "model",
        "tokens",
        "questions",
        "direct_first",
        "direct_top5",
        "exact_first",
        "ordered_ndcg10",
        "weights_bytes",
        "index_bytes",
        "chromium",
        "browser_first_ms",
        "browser_warm_median_ms",
        "browser_warm_p95_ms",
        "peak_pss_delta_mib",
        "min_cosine_to_node",
    ]
    joined = []
    with (out / "comparison.csv").open(encoding="utf8") as f:
        for row in csv.DictReader(f):
            if not row["config"].endswith("-Ask"):
                continue
            model_id = int(row["config"].split("-")[0])
            _, name, version, n, first, median, p95, peak, cos = by_model[model_id]
            assert n == int(row["n"]) and name == row["model"]
            joined.append(
                [
                    row["config"],
                    name,
                    row["tokens"],
                    n,
                    *[row[field] for field in header[4:10]],
                    version,
                    round(float(first), 2),
                    round(float(median), 2),
                    round(float(p95), 2),
                    peak,
                    cos,
                ]
            )
    assert len(joined) == len(results) * len(read(out / "run.json")["grid"]["tokens"])
    write("chromium.csv", header, joined)


if __name__ == "__main__":
    main()
