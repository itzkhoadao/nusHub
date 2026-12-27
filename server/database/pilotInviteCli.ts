import {z} from "zod";
import {issuePilotInvite} from "../auth/pilotInvites";
import {pool} from "../db";
import {env} from "../config/env";

async function main(){
  if(env.REGISTRATION_MODE!=="invite_only")throw new Error("Set REGISTRATION_MODE=invite_only before issuing pilot invitations");
  const email=z.string().email().max(254).parse(process.argv[2]);
  const token=await issuePilotInvite(email);
  const link=new URL("/register",env.CLIENT_URL);
  link.hash=new URLSearchParams({invite:token}).toString();
  // The operator must convey the link privately; this command never sends messages.
  process.stdout.write(link.toString()+"\n");
}
void main().catch(error=>{console.error(error.message);process.exitCode=1;}).finally(()=>pool.end());
