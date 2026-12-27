import {createHash,randomBytes} from "node:crypto";
import type {PoolClient} from "pg";
import {pool} from "../db";

const digest=(token:string)=>createHash("sha256").update(token).digest("hex");
export async function issuePilotInvite(email:string){
  const token=randomBytes(32).toString("base64url");
  await pool.query("INSERT INTO pilot_invites(token_hash,email,expires_at) VALUES($1,$2,NOW()+interval '7 days')",[digest(token),email.trim().toLowerCase()]);
  return token;
}
export async function redeemPilotInvite(client:PoolClient,email:string,token:unknown){
  if(typeof token!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(token))return false;
  const result=await client.query("UPDATE pilot_invites SET redeemed_at=NOW() WHERE token_hash=$1 AND email=$2 AND redeemed_at IS NULL AND expires_at>NOW() RETURNING email",[digest(token),email.toLowerCase()]);
  return Boolean(result.rowCount);
}
