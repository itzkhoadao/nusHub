"""Pinned local extractive QA experiment, no network or remote inference."""
import argparse
import hashlib
import json
import time
from pathlib import Path
import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

parser = argparse.ArgumentParser()
parser.add_argument("input", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--cache", type=Path, required=True)
args = parser.parse_args()
revision = "6d1aeed784b6386659454d3be72de76fad8b73db"
snapshot = args.cache / "models--onnx-community--roberta-base-squad2-ONNX" / "snapshots" / revision
files = ["onnx/model_quantized.onnx", "tokenizer.json", "config.json"]
hashes = {name: hashlib.sha256((snapshot / name).read_bytes()).hexdigest() for name in files}
expected_hashes = {
    "onnx/model_quantized.onnx": "b573474247f705a1d0bd21997e690d8b7f8bc4379066fc11498bcdd08f735b6b",
    "tokenizer.json": "2bb1a22cfbe25b8e5a232b7fc4d7fc5073923b45724a5f813b00811bb6620f66",
    "config.json": "115450d73e93910d842f1f905b00eb2620a2a2a2a6a99c409c378956e693aa6f",
}
if hashes != expected_hashes:
    raise SystemExit("Pinned QA model file digest mismatch")
tokenizer = Tokenizer.from_file(str(snapshot / "tokenizer.json"))
tokenizer.enable_truncation(max_length=512, strategy="only_second", stride=64)
options = ort.SessionOptions()
options.intra_op_num_threads = 4
session = ort.InferenceSession(str(snapshot / files[0]), sess_options=options, providers=["CPUExecutionProvider"])
inputs = {item.name for item in session.get_inputs()}
data = json.loads(args.input.read_text(encoding="utf-8"))
results = []
for case in data:
    start = time.perf_counter()
    candidates = []
    tokens = 0
    for passage in case["passages"]:
        encoded = tokenizer.encode(case["question"], passage["content"])
        for encoding in [encoded, *encoded.overflowing]:
            values = {"input_ids": encoding.ids, "attention_mask": encoding.attention_mask, "token_type_ids": encoding.type_ids}
            start_logits, end_logits = session.run(None, {name: np.array([values[name]], dtype=np.int64) for name in inputs})
            start_logits, end_logits = start_logits[0], end_logits[0]
            tokens += len(encoding.ids)
            null_score = float(start_logits[0] + end_logits[0])
            indexes = [i for i, seq in enumerate(encoding.sequence_ids) if seq == 1]
            if not indexes:
                continue
            best = max(((float(start_logits[i] + end_logits[j]), i, j) for i in indexes for j in range(i, min(i+40, indexes[-1]+1))), key=lambda v: v[0])
            score, i, j = best
            left, right = encoding.offsets[i][0], encoding.offsets[j][1]
            answer = passage["content"][left:right]
            if answer.strip():
                candidates.append({"passage": passage["id"], "answer": answer, "start": left, "end": right, "margin": score-null_score})
    strongest = max(candidates, key=lambda c: c["margin"], default=None)
    results.append({"id": case["id"], "candidate": strongest, "passageCandidates": [max((c for c in candidates if c["passage"]==p["id"]),key=lambda c:c["margin"],default=None) for p in case["passages"]], "answered": bool(strongest and strongest["margin"] >= 3), "inputTokens": tokens, "latencyMs": (time.perf_counter()-start)*1000})
args.output.write_text(json.dumps({"model":"onnx-community/roberta-base-squad2-ONNX", "revision":revision, "modelFiles":hashes, "threshold":3, "results":results}), encoding="utf-8")
