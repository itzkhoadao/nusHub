import { pool } from "../db";
import { deleteStoredObject } from "../utils/r2Storage";

export async function processAccountFileCleanup(remove=deleteStoredObject){
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const job=await client.query<{storage_key:string}>("SELECT storage_key FROM account_file_cleanup ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED");
    if(job.rows[0]){
      await remove(job.rows[0].storage_key);
      await client.query("DELETE FROM account_file_cleanup WHERE storage_key=$1",[job.rows[0].storage_key]);
    }
    await client.query("COMMIT");
  }catch(error){await client.query("ROLLBACK");throw error;}
  finally{client.release();}
}
