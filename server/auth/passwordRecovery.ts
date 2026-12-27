import { getSocketServer } from "../socket";
import { createHash, randomBytes } from "node:crypto";
import bcrypt from "bcryptjs";
import { pool } from "../db";

const hashToken=(token:string)=>createHash("sha256").update(token).digest("hex");
export type RecoveryDelivery=(email:string,token:string)=>Promise<void>;

export async function requestRecovery(email:string,deliver:RecoveryDelivery) {
  const token=randomBytes(32).toString("base64url");
  const client=await pool.connect();
  let recipient:string|undefined;
  try{
    await client.query("BEGIN");
    const user=await client.query("SELECT id,email FROM users WHERE lower(email)=lower($1) AND password_hash<>'' FOR UPDATE",[email]);
    if(user.rowCount===1){
      const row=user.rows[0];
      const recent=await client.query("SELECT 1 FROM password_recovery_tokens WHERE user_id=$1 AND created_at > NOW()-interval '1 minute'",[row.id]);
      if(!recent.rowCount){
        await client.query("UPDATE password_recovery_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL",[row.id]);
        await client.query("INSERT INTO password_recovery_tokens(token_hash,user_id,expires_at) VALUES($1,$2,NOW()+interval '30 minutes')",[hashToken(token),row.id]);
        recipient=row.email;
      }
    }
    await client.query("COMMIT");
  }catch(error){await client.query("ROLLBACK");throw error;}
  finally{client.release();}
  if(recipient)await deliver(recipient,token);
}

export async function resetPassword(token:string,password:string) {
  const hashedPassword=await bcrypt.hash(password,12);
  const client=await pool.connect();
  try{
    await client.query("BEGIN");
    const recovery=await client.query("SELECT user_id FROM password_recovery_tokens WHERE token_hash=$1",[hashToken(token)]);
    if(!recovery.rowCount){await client.query("ROLLBACK");return false;}
    const userId=recovery.rows[0].user_id;
    await client.query("SELECT id FROM users WHERE id=$1 FOR UPDATE",[userId]);
    const claimed=await client.query("UPDATE password_recovery_tokens SET used_at=NOW() WHERE token_hash=$1 AND used_at IS NULL AND expires_at>NOW() RETURNING user_id",[hashToken(token)]);
    if(!claimed.rowCount){await client.query("ROLLBACK");return false;}
    await client.query("UPDATE users SET password_hash=$2, session_version=session_version+1 WHERE id=$1",[userId,hashedPassword]);
    await client.query("UPDATE password_recovery_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL",[userId]);
    await client.query("COMMIT");
    getSocketServer()?.in("user:"+userId).disconnectSockets(true);
    return true;
  }catch(error){await client.query("ROLLBACK");throw error;}
  finally{client.release();}
}
