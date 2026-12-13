"""Build from a reviewed public help.gz and pinned BGE model in staging."""

from tokenizers import Tokenizer
import onnxruntime as ort
import sys, re
from pathlib import Path
import json, gzip, numpy as np, struct, hashlib


def pack(data, chunks, vec, model, revision, limit):
    docs = json.loads(gzip.decompress(data))
    # JS String.slice expects UTF-16 offsets, not Python code points.
    texts = [
        re.sub(r"\s+", " ", re.sub(r"<(?:r|\d+,\d+,\d+)>", "", h["b"])).strip()
        for h in docs
    ]
    bounds = []
    ends = [0] * len(texts)
    for i, x, y in chunks:
        t = texts[i]
        assert 0 <= x <= ends[i] < y <= len(t)
        ends[i] = y
        bounds.append(
            [i, len(t[:x].encode("utf-16le")) // 2, len(t[:y].encode("utf-16le")) // 2]
        )
    assert list(map(len, texts)) == ends
    assert (
        vec.shape == (len(bounds), 384)
        and vec.dtype == np.int8
        and vec.any(axis=1).all()
    )
    meta = dict(
        rows=bounds,
        model=model,
        revision=revision,
        limit=limit,
        source=hashlib.sha256(gzip.decompress(data)).hexdigest(),
    )
    header = json.dumps(meta, separators=(",", ":")).encode()
    return struct.pack("<I", len(header)) + header + vec.tobytes()


model = "Xenova/bge-small-en-v1.5"
revision = "ea104dacec62c0de699686887e3f920caeb4f3e3"


def build(p, cap=192):
    if not __debug__:
        raise RuntimeError("Build requires coverage assertions")
    for path, expected in [
        (
            "tokenizer.json",
            "d241a60d5e8f04cc1b2b3e9ef7a4921b27bf526d9f6050ab90f9267a1f9e5c66",
        ),
        (
            "onnx/model_quantized.onnx",
            "6c9c6101a956d62dfb5e7190c538226c0c5bb9cb27b651234b6df063ee7dbfe4",
        ),
    ]:
        if hashlib.sha256((Path(p) / path).read_bytes()).hexdigest() != expected:
            raise ValueError("Unexpected model asset " + path)
    source = Path("help.gz").read_bytes()
    docs = json.loads(gzip.decompress(source))
    tok = Tokenizer.from_file(p + "/tokenizer.json")
    tok.no_truncation()
    tok.no_padding()
    chunks = []
    inputs = []
    for j, h in enumerate(docs):
        text = re.sub(r"\s+", " ", re.sub(r"<(?:r|\d+,\d+,\d+)>", "", h["b"])).strip()
        title = " ".join(h["a"]) + ". "
        room = cap - len(tok.encode(title).ids)
        assert room > 0
        offsets = tok.encode(text, add_special_tokens=False).offsets
        a = 0
        while a < len(offsets):
            b = min(len(offsets), a + room)
            while True:
                assert b > a
                x = offsets[a][0] if a else 0
                y = offsets[b - 1][1] if b < len(offsets) else len(text)
                tokens = tok.encode(title + text[x:y]).ids
                if len(tokens) <= cap:
                    break
                b -= 1
            inputs.append(tokens)
            chunks.append([j, x, y])
            if b == len(offsets):
                break
            a = max(a + 1, b - cap // 6)
    print(len(chunks), max(map(len, inputs)), flush=True)
    opt = ort.SessionOptions()
    opt.intra_op_num_threads = 1
    opt.inter_op_num_threads = 1
    sess = ort.InferenceSession(p + "/onnx/model_quantized.onnx", sess_options=opt)
    names = [x.name for x in sess.get_inputs()]
    print(names, [x.name for x in sess.get_outputs()], flush=True)
    arr = np.empty((len(chunks), 384), np.int8)
    order = sorted(range(len(inputs)), key=lambda x: len(inputs[x]))
    for n in range(0, len(order), 12):
        batch = order[n : n + 12]
        data = np.zeros((len(batch), len(inputs[batch[-1]])), dtype=np.int64)
        for r, k in enumerate(batch):
            data[r, : len(inputs[k])] = inputs[k]
        mask = (data != 0).astype(np.int64)
        args = dict(
            input_ids=data, attention_mask=mask, token_type_ids=np.zeros_like(data)
        )
        v = sess.run(None, {key: args[key] for key in names})[0]
        v = v[:, 0, :]  # BGE CLS pooling
        arr[batch] = np.rint(127 * v / np.max(abs(v), axis=1, keepdims=True))

    result = pack(source, chunks, arr, model, revision, cap)
    Path("semantic.bin").write_bytes(result)
    print("semantic.bin", hashlib.sha256(result).hexdigest())


if __name__ == "__main__":
    build(sys.argv[1])
