"""Local-only semantic embedding backend for the archived retrieval benchmark."""
import argparse
import hashlib
import json
import os
import time
from pathlib import Path

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["HF_HUB_DISABLE_TELEMETRY"] = "1"
os.environ["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "1"

from fastembed import TextEmbedding

parser = argparse.ArgumentParser()
parser.add_argument("input", type=Path)
parser.add_argument("output", type=Path)
parser.add_argument("--cache", required=True, type=Path)
args = parser.parse_args()
model_name = "BAAI/bge-small-en-v1.5"
revision = "aa8f8b060edb00e03bfdd08813a2949946c8ba55"
snapshot = args.cache / "models--qdrant--bge-small-en-v1.5-onnx-q" / "snapshots" / revision
if not snapshot.is_dir():
    raise SystemExit("Pinned local model snapshot missing; download explicitly before inference")
data = json.loads(args.input.read_text(encoding="utf-8"))
model = TextEmbedding(model_name, cache_dir=str(args.cache), specific_model_path=str(snapshot), threads=4, local_files_only=True)
started = time.perf_counter()
documents = [vector.tolist() for vector in model.passage_embed(data["documents"])]
document_ms = (time.perf_counter() - started) * 1000
started = time.perf_counter()
queries = [vector.tolist() for vector in model.query_embed(data["queries"])]
query_ms = (time.perf_counter() - started) * 1000
hashes = {str(file.relative_to(snapshot)): hashlib.sha256(file.read_bytes()).hexdigest() for file in snapshot.rglob("*") if file.is_file()}
args.output.write_text(json.dumps({"model": model_name, "revision": revision, "modelFiles": hashes, "documentMs": document_ms, "queryMs": query_ms, "documents": documents, "queries": queries}), encoding="utf-8")
