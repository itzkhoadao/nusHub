import { getSourceAvailability } from "./sourceAvailability";
import { pool } from "../../db";

async function main() {
  const now = new Date();
  const sources = await getSourceAvailability();
  const report = sources.map(source => ({
    ...source,
    expiresAt: source.lastVerifiedAt ? new Date(Date.parse(source.lastVerifiedAt) + source.maxAgeHours * 3600000).toISOString() : null,
    action: source.status === "available" ? "retain until expiry" : "inspect, approve and refresh during the next monthly review",
  }));
  console.log(JSON.stringify({ checkedAt: now.toISOString(), mode: "read-only", sources: report }, null, 2));
}
void main().catch(error => {
  console.error("Freshness audit failed", error instanceof Error ? error.name : "unknown");
  process.exitCode = 1;
}).finally(() => pool.end());
