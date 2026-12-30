import { withSpan, traceCallback } from "./observability/tracing";
import { count, observe } from "./observability/metrics";
import { Pool, type PoolClient } from "pg";
import { env } from "./config/env";

const instrumented = new WeakSet<PoolClient>();
function instrumentClient(client:PoolClient){
  if(instrumented.has(client))return client;
  instrumented.add(client);
  const original=client.query.bind(client);
  // pg's pool internally uses callbacks; retain the original callback contract.
  client.query=((...args:unknown[])=>{
    const last=args.at(-1);
    if(typeof last==="function"){
      return traceCallback("db.query",finish=>original(...args.slice(0,-1) as [string],(error,result)=>{
        finish(error);
        (last as (error:unknown,result:unknown)=>void)(error,result);
      }));
    }
    if(typeof args[0]!=="string" && typeof (args[0] as {submit?:unknown})?.submit==="function")return original(...args as [string]);
    return withSpan("db.query",()=>original(...args as [string]));
  }) as PoolClient["query"];
  return client;
}

class InstrumentedPool extends Pool {
  connect(): Promise<PoolClient>;
  connect(callback: Parameters<Pool["connect"]>[0]): void;
  connect(callback?: Parameters<Pool["connect"]>[0]): Promise<PoolClient> | void {
    const started=performance.now();
    if(callback){super.connect((error,client,release)=>{observe("db.pool.acquire",performance.now()-started);callback(error,client?instrumentClient(client):client,release);});return;}
    return withSpan("db.pool.acquire",()=>super.connect().then(instrumentClient)).finally(()=>observe("db.pool.acquire",performance.now()-started));
  }
}
export const pool = new InstrumentedPool({
  connectionString: env.DATABASE_URL,
  max:env.DB_POOL_MAX,
  connectionTimeoutMillis: 3000,
});

pool.on("acquire",()=>count("db.pool.acquisitions"));
 pool.on("error",()=>{count("db.pool.idle_errors");});
