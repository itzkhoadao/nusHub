import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { KnowledgeIngestionService } from "../ai/knowledge/KnowledgeIngestionService";
import { PostgresKnowledgeRepository } from "../ai/knowledge/PostgresKnowledgeRepository";
import { parseKnowledgeDocument } from "../ai/knowledge/documentParser";
import { knowledgeManifestHash, type SourceApproval } from "../ai/knowledge/sourceApproval";
import { getKnowledgeSource, KNOWLEDGE_SOURCE_REGISTRY_VERSION } from "../ai/knowledge/sourceRegistry";
import { sha256 } from "../ai/knowledge/chunkDocument";
import type { KnowledgeManifest } from "../ai/knowledge/manifest";
import type { FetchedKnowledgeDocument } from "../ai/knowledge/types";

async function main() {
  const target = new URL(process.env.DATABASE_URL ?? "");
  assert.equal(target.pathname, "/nushub_integration_test");
  assert.ok(["localhost", "127.0.0.1"].includes(target.hostname));
  const { pool } = await import("../db");
  const { runMigrations } = await import("./migrate");
  const source = getKnowledgeSource("nus_libraries");
  const url = "https://nus.edu.sg/nuslibraries/fixture-" + randomUUID();
  const manifest: KnowledgeManifest = { sourceId: source.id, documents: [{ url, metadata: { page_type: "fixture" } }] };
  const repository = new PostgresKnowledgeRepository(pool);
  const now = new Date();
  let text = "Original synthetic library version.";
  let embeddingCalls = 0;
  function fetched(): FetchedKnowledgeDocument {
    return { bytes: Buffer.from("<main><p>" + text.repeat(10) + "</p></main>"), canonicalUrl: url, contentType: "text/html", etag: null, lastModified: null, fetchedAt: now.toISOString() };
  }
  async function approval(): Promise<SourceApproval> {
    const parsed = await parseKnowledgeDocument(fetched(), { metadata: { page_type: "fixture" } });
    return { sourceId: source.id, manifestHash: knowledgeManifestHash(manifest), registryVersion: KNOWLEDGE_SOURCE_REGISTRY_VERSION, inspectedAt: now.toISOString(), reviewedAt: now.toISOString(), reviewer: "Synthetic integration fixture", decision: "approved", notes: "Database exercise only", documents: [{ canonicalUrl: url, contentHash: sha256(parsed.content) }] };
  }
  function service(review: SourceApproval) {
    return new KnowledgeIngestionService({ approval: review, now: () => now, embeddingBatchSize: 2, registryVersion: KNOWLEDGE_SOURCE_REGISTRY_VERSION, repository, fetcher: { fetch: async () => fetched() }, embeddingProvider: { model: "gemini-embedding-001", dimensions: 768, embedDocuments: async inputs => { embeddingCalls++; return inputs.map(() => Array(768).fill(0.01)); }, embedQuery: async () => [] } });
  }
  await runMigrations();
  assert.equal((await pool.query("SELECT id FROM ai_sources WHERE id=$1",[source.id])).rowCount,0,"Clean fixture source required");
  try {
    const oldApproval = await approval();
    const first = await service(oldApproval).ingestSource(manifest);
    text = "Changed synthetic library version.";
    const calls = embeddingCalls;
    await assert.rejects(service(oldApproval).ingestSource(manifest), /differs/);
    assert.equal(embeddingCalls,calls);
    assert.equal((await pool.query("SELECT id FROM ai_source_versions WHERE source_id=$1 AND status='published'",[source.id])).rows[0].id,first.versionId);
    const second = await service(await approval()).ingestSource(manifest);
    assert.notEqual(second.versionId,first.versionId);
    text = "Original synthetic library version.";
    const beforeReuse = embeddingCalls;
    const restored = await service(await approval()).ingestSource(manifest);
    assert.equal(restored.versionId,first.versionId);
    assert.equal(embeddingCalls,beforeReuse);
    assert.equal((await pool.query("SELECT id FROM ai_source_versions WHERE source_id=$1 AND status='published'",[source.id])).rows[0].id,first.versionId);
    assert.equal((await pool.query("SELECT status FROM ai_source_versions WHERE id=$1",[second.versionId])).rows[0].status,"superseded");
    console.log("Approved publication, changed-content rejection, preserved version and fresh reapproval rollback passed");
  } finally {
    await pool.query("DELETE FROM ai_chunks WHERE source_id=$1",[source.id]);
    await pool.query("DELETE FROM ai_documents WHERE source_version_id IN (SELECT id FROM ai_source_versions WHERE source_id=$1)",[source.id]);
    await pool.query("DELETE FROM ai_source_versions WHERE source_id=$1",[source.id]);
    await pool.query("DELETE FROM ai_ingestion_runs WHERE source_id=$1",[source.id]);
    await pool.query("DELETE FROM ai_sources WHERE id=$1",[source.id]);
    await pool.end();
  }
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
