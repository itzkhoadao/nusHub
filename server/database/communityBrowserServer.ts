import { startTracing, stopTracing } from "../observability/tracing";
import { startOpenTelemetry } from "../observability/openTelemetry";
import http from "node:http";
import { createApp } from "../app";
import { configureSocketServer, configureRedisSocketAdapter } from "../socket";
import { runMigrations } from "../database/migrate";
import { startMessageDispatcher } from "../database/messageDispatcher";
import { env } from "../config/env";
import type { NusModsModule, NusModsSourceMetadata } from "../ai/retrieval/NusModsTypes";

// Deliberately fictional catalogue for the loopback portfolio demo.
const demoCatalogue = [
  {moduleCode:"CS2103T",title:"Software Engineering (demo fixture)"},
  {moduleCode:"CS2040",title:"Data Structures (demo fixture)"},
  {moduleCode:"MA1521",title:"Mathematics (demo fixture)"},
];
function demoSource(year:string):NusModsSourceMetadata {
  return {academicYear:year,sourceId:"nusmods_api",contentHash:"synthetic-demo",fetchedAt:"2026-01-01T00:00:00Z",stale:true,synthetic:true,url:"http://127.0.0.1:5510/modules"};
}
const demoModuleClient = {
  async listModules(year:string){return {modules:demoCatalogue.map(item=>({...item,semesters:[]})),source:demoSource(year)};},
  async getModule(year:string,code:string){
    const item=demoCatalogue.find(entry=>entry.moduleCode===code);
    if(!item)return {status:"not_found" as const};
    const module:NusModsModule={...item,acadYear:year,description:"Fictional demonstration data. Verify real course requirements with the official catalogue.",moduleCredit:"Demo only",semesterData:[]};
    return {status:"found" as const,module,source:demoSource(year)};
  },
};

async function main() {
  if (env.NODE_ENV !== "test" || new URL(env.DATABASE_URL).pathname !== "/nushub_integration_test" || !["127.0.0.1","localhost"].includes(new URL(env.DATABASE_URL).hostname)) throw new Error("Fixture database required");
  startOpenTelemetry();
  startTracing();
  await runMigrations();
  const server = http.createServer(createApp({moduleClient:process.env.LOCAL_DEMO_CATALOGUE==="true"?demoModuleClient:{getModule:async()=>{throw new Error("Fixture catalogue unavailable");},listModules:async()=>{throw new Error("Fixture catalogue unavailable");}}}));
  await configureRedisSocketAdapter(configureSocketServer(server));
  if (!env.REDIS_URL && process.env.TEST_PAUSE_DISPATCH !== "1") startMessageDispatcher();
  server.on("close",()=>void stopTracing());
  server.listen(env.PORT, "127.0.0.1");
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
