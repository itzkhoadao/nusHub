import { pool } from "../../db";
import { listKnowledgeSources } from "./sourceRegistry";

export async function getSourceAvailability(database = pool) {
  const sources = listKnowledgeSources().filter(source => source.enabled);
  const result = await database.query<{id:string; enabled:boolean; verified_at:Date|null; fresh:boolean}>(
    `SELECT s.id, s.enabled, v.verified_at,
      (v.verified_at <= NOW() AND v.verified_at >= NOW() - make_interval(hours => LEAST(s.max_staleness_hours, policy.hours))) AS fresh
      FROM ai_sources s
      JOIN unnest($1::text[], $2::integer[]) AS policy(id,hours) ON policy.id=s.id
      LEFT JOIN ai_source_versions v ON v.source_id=s.id AND v.status='published'`,
    [sources.map(s=>s.id),sources.map(s=>s.maxStalenessHours)],
  );
  const byId = new Map(result.rows.map(row=>[row.id,row]));
  return sources.map(source=>{
    const row=byId.get(source.id);
    return {
      id:source.id, title:source.name, url:source.baseUrl,
      lastVerifiedAt:row?.verified_at?.toISOString() ?? null,
      status:row?.enabled && row.fresh ? "available" : row?.verified_at && row.enabled ? "expired" : "unavailable",
      maxAgeHours:source.maxStalenessHours,
    };
  });
}
