"""Full-text, token-bounded, overlapping passages for Q8 BERT-style encoders."""

from tokenizers import Tokenizer
import json, re, numpy as np, onnxruntime as ort


def build(model, docs, directory, cap, out):
    p = str(directory)
    tok = Tokenizer.from_file(p + "/tokenizer.json")
    tok.no_truncation()
    tok.no_padding()
    chunks = []
    inputs = []
    prefix = model["passage"]
    for j, h in enumerate(docs):
        text = re.sub(r"\s+", " ", re.sub(r"<(?:r|\d+,\d+,\d+)>", "", h["b"])).strip()
        title = prefix + " ".join(h["a"]) + ". "
        room = cap - len(tok.encode(title).ids)
        assert room > 0
        last = 0
        offsets = tok.encode(text, add_special_tokens=False).offsets
        a = 0
        while a < len(offsets):
            b = min(len(offsets), a + room)
            while True:
                assert b > a, "title exhausts token budget"
                x = offsets[a][0] if a else 0
                y = offsets[b - 1][1] if b < len(offsets) else len(text)
                tokens = tok.encode(title + text[x:y]).ids
                if len(tokens) <= cap:
                    break
                b -= 1
            assert x <= last < y
            last = y
            inputs.append(tokens)
            chunks.append([j, x, y])
            if b == len(offsets):
                break
            a = max(a + 1, b - cap // 6)
        assert last == len(text) and last > 0
    print(out, len(chunks), max(map(len, inputs)), flush=True)
    opt = ort.SessionOptions()
    opt.intra_op_num_threads = 1
    opt.inter_op_num_threads = 1
    sess = ort.InferenceSession(p + "/onnx/model_quantized.onnx", sess_options=opt)
    names = [x.name for x in sess.get_inputs()]
    print(names, [x.name for x in sess.get_outputs()], flush=True)
    arr = np.empty((len(chunks), sess.get_outputs()[0].shape[-1]), np.int8)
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
        if v.ndim == 3:
            v = (
                v[:, 0, :]
                if model["pooling"] == "cls"
                else (v * mask[:, :, None]).sum(1) / mask.sum(1)[:, None]
            )
        if model["center"]:
            v = v - v.mean(1, keepdims=True)
        arr[batch] = np.rint(127 * v / np.max(abs(v), axis=1, keepdims=True))

    assert arr.any(axis=1).all()
    arr.tofile(str(out) + ".bin")
    out.with_suffix(".json").write_text(json.dumps(chunks, separators=(",", ":")))
