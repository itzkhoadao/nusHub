import { env } from "../config/env";
import type { RecoveryDelivery } from "./passwordRecovery";

// A configured private mail relay accepts a JSON request. Tests inject a local delivery function.
export function configuredRecoveryDelivery(): RecoveryDelivery | undefined {
  if(!env.RECOVERY_MAIL_URL||!env.RECOVERY_MAIL_TOKEN)return undefined;
  const endpoint=new URL(env.RECOVERY_MAIL_URL);
  if(endpoint.protocol!=="https:" && !(env.NODE_ENV!=="production" && ["127.0.0.1","localhost"].includes(endpoint.hostname)))throw new Error("Recovery mail relay requires HTTPS");
  return async(email,token)=>{
    const link=new URL("/reset-password",env.CLIENT_URL);
    link.hash=new URLSearchParams({token}).toString();
    const response=await fetch(endpoint,{
      method:"POST",redirect:"error",headers:{"Content-Type":"application/json",Authorization:"Bearer "+env.RECOVERY_MAIL_TOKEN},
      body:JSON.stringify({to:email,subject:"NUSHub account recovery",text:"Open this single-use link within 30 minutes: "+link}),
      signal:AbortSignal.timeout(5000),
    });
    if(!response.ok)throw new Error("Recovery mail delivery failed");
  };
}
