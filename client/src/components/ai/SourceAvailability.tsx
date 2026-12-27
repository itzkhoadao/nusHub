import { useState } from "react";
import { listAiSources, type AiSourceAvailability } from "../../utils/aiApi";

export default function SourceAvailability() {
  const [sources, setSources] = useState<AiSourceAvailability[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  async function refresh() {
    setLoading(true); setError(false);
    try { setSources(await listAiSources()); }
    catch { setError(true); }
    finally { setLoading(false); }
  }
  return <details className="ai-source-availability" onToggle={event => {
    if (event.currentTarget.open && !loading) void refresh();
  }}>
    <summary>Official source availability</summary>
    <p>Sources are manually reviewed monthly. Expired evidence is withheld from new answers.</p>
    <button type="button" disabled={loading} onClick={() => void refresh()}>Refresh status</button>
    {loading && <p role="status">Checking source status…</p>}
    {error && <p role="alert">Source status is unavailable. Try refreshing.</p>}
    {!loading && !error && sources && <ul>{sources.map(source => <li key={source.id}>
      <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a>
      <span> · {source.status === "available" ? "Available" : source.status === "expired" ? "Expired" : "Unavailable"}</span>
      <small>Last verified {source.lastVerifiedAt ? new Date(source.lastVerifiedAt).toLocaleString() : "— no verified snapshot"}</small>
    </li>)}</ul>}
  </details>;
}
