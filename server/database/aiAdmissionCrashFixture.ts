import { createClient } from "redis";
import { RedisAiAdmission } from "../ai/conversation/AiAdmission";

async function main() {
  const prefix = process.argv[2];
  if (!prefix?.startsWith("fixture:{")) throw new Error("Fixture namespace required");
  const redis = createClient({url:"redis://127.0.0.1:56379", disableOfflineQueue:true});
  await redis.connect();
  const admission = new RedisAiAdmission(redis, {perUser:1,global:2,burst:3,refillPerSecond:0.01,leaseMs:1200},prefix);
  await admission.acquire("killed-replica");
  process.stdout.write("acquired\n");
  setInterval(()=>undefined,1000);
}
void main().catch(error=>{console.error(error);process.exitCode=1;});
