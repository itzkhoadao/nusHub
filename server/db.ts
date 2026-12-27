import { count, observe } from "./observability/metrics";
import { Pool, type PoolClient } from "pg";
import { env } from "./config/env";

class InstrumentedPool extends Pool {
  connect(): Promise<PoolClient>;
  connect(callback: Parameters<Pool["connect"]>[0]): void;
  connect(callback?: Parameters<Pool["connect"]>[0]): Promise<PoolClient> | void {
    const started=performance.now();
    if(callback){super.connect((error,client,release)=>{observe("db.pool.acquire",performance.now()-started);callback(error,client,release);});return;}
    return super.connect().finally(()=>observe("db.pool.acquire",performance.now()-started));
  }
}
export const pool = new InstrumentedPool({
  connectionString: env.DATABASE_URL,
  max:env.DB_POOL_MAX,
});

pool.on("acquire",()=>count("db.pool.acquisitions"));
