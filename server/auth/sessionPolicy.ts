import { env } from "../config/env";
import type { NextFunction, Request, Response } from "express";
import { pool } from "../db";
import { getOptionalAuthenticatedUser } from "./tokens";
import type { AuthUser } from "../types";

export async function isSessionCurrent(user: AuthUser) {
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(user.id))return false;
  const result=await pool.query("SELECT 1 FROM users WHERE id=$1::uuid AND session_version=$2 AND ($3::boolean=false OR pilot_admitted_at IS NOT NULL)",[user.id,user.session_version??0,env.REGISTRATION_MODE==="invite_only"]);
  return Boolean(result.rowCount);
}

// Run before replay middleware so a revoked session cannot retrieve cached responses.
export async function validatePresentedSession(req:Request,res:Response,next:NextFunction) {
  const user=getOptionalAuthenticatedUser(req.headers.authorization);
  if(!user){
    if(env.REGISTRATION_MODE==="invite_only"&&!req.path.startsWith("/auth/")){res.status(401).json({error:"Pilot sign-in required"});return;}
    next();return;
  }
  try{
    if(!await isSessionCurrent(user)){res.status(401).json({error:"Session expired. Please sign in again."});return;}
    next();
  }catch(error){next(error);}
}
