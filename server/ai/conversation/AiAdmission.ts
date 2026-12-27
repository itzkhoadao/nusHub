import { adjust, count } from "../../observability/metrics";
import { randomUUID } from "node:crypto";
import { createClient } from "redis";
import { env } from "../../config/env";
import { awaitWithAbort } from "../domain/abortableOperation";
import { AiConcurrencyLimitError } from "./AiRequestCoordinator";

export class AiAdmissionError extends Error {
  constructor(readonly code: "AI_RATE_LIMITED"|"AI_OVERLOADED"|"AI_COORDINATION_UNAVAILABLE", readonly retryAfter: number) {
    super(code);
  }
}
export type AdmissionLease = { signal: AbortSignal; release(): Promise<void> };
export interface AdmissionCoordinator {
  acquire(userId:string, signal?:AbortSignal): Promise<AdmissionLease>;
}

type Options = { perUser:number; global:number; burst:number; refillPerSecond:number; leaseMs:number };
type Redis = { readonly isReady: boolean; eval(script: string, options: { keys: string[]; arguments: string[] }): Promise<unknown> };

// Redis time is used for token refill and lease expiry, across all replicas.
// All keys share a hash tag to allow atomic execution in a Redis Cluster.
const acquireScript = `
local nowParts=redis.call('TIME')
local now=tonumber(nowParts[1])*1000+math.floor(tonumber(nowParts[2])/1000)
local token=ARGV[1]
local lease=tonumber(ARGV[2])
local userLimit=tonumber(ARGV[3])
local globalLimit=tonumber(ARGV[4])
local burst=tonumber(ARGV[5])
local refill=tonumber(ARGV[6])/1000
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',now)
redis.call('ZREMRANGEBYSCORE',KEYS[2],'-inf',now)
local bucket=redis.call('HMGET',KEYS[3],'tokens','at')
local balance=math.min(burst,tonumber(bucket[1] or burst)+math.max(0,now-tonumber(bucket[2] or now))*refill)
if balance<1 then return {1,math.max(1,math.ceil((1-balance)/refill/1000))} end
if redis.call('ZCARD',KEYS[2])>=userLimit then return {2,1} end
if redis.call('ZCARD',KEYS[1])>=globalLimit then return {3,1} end
redis.call('HSET',KEYS[3],'tokens',balance-1,'at',now)
redis.call('PEXPIRE',KEYS[3],math.ceil(burst/refill)+1000)
redis.call('ZADD',KEYS[1],now+lease,token)
redis.call('ZADD',KEYS[2],now+lease,token)
redis.call('PEXPIRE',KEYS[1],lease*2)
redis.call('PEXPIRE',KEYS[2],lease*2)
return {0,0}
`;
const renewScript = `
local t=redis.call('TIME')
local now=tonumber(t[1])*1000+math.floor(tonumber(t[2])/1000)
local a=redis.call('ZSCORE',KEYS[1],ARGV[1])
local b=redis.call('ZSCORE',KEYS[2],ARGV[1])
if not a or not b or tonumber(a)<=now or tonumber(b)<=now then return 0 end
local lease=tonumber(ARGV[2])
redis.call('ZADD',KEYS[1],now+lease,ARGV[1])
redis.call('ZADD',KEYS[2],now+lease,ARGV[1])
redis.call('PEXPIRE',KEYS[1],lease*2)
redis.call('PEXPIRE',KEYS[2],lease*2)
return 1
`;
const releaseScript = `redis.call('ZREM',KEYS[1],ARGV[1]);redis.call('ZREM',KEYS[2],ARGV[1]);return 1`;

export class RedisAiAdmission implements AdmissionCoordinator {
  constructor(private redis:Redis,private options:Options,private prefix="nushub:{ai-admission}"){}
  private async command(script:string,keys:string[],args:string[]){
    if(!this.redis.isReady)throw new AiAdmissionError("AI_COORDINATION_UNAVAILABLE",2);
    try {
      return await awaitWithAbort(this.redis.eval(script,{keys,arguments:args}),AbortSignal.timeout(1000));
    } catch {
      throw new AiAdmissionError("AI_COORDINATION_UNAVAILABLE",2);
    }
  }
  async acquire(userId:string,signal?:AbortSignal):Promise<AdmissionLease>{
    signal?.throwIfAborted();
    const token=randomUUID();
    const keys=[this.prefix+":global",this.prefix+":user:"+userId];
    const {leaseMs,perUser,global,burst,refillPerSecond}=this.options;
    const result=await this.command(acquireScript,[...keys,this.prefix+":bucket:"+userId],[token,...[leaseMs,perUser,global,burst,refillPerSecond].map(String)]) as number[];
    if(result[0]===1)throw new AiAdmissionError("AI_RATE_LIMITED",result[1]);
    if(result[0]===2)throw new AiConcurrencyLimitError();
    if(result[0]===3)throw new AiAdmissionError("AI_OVERLOADED",result[1]);
    adjust("ai.active_local_leases",1);
    count("ai.admitted");
    const controller=new AbortController();
    let released=false;
    let renewing=false;
    const timer=setInterval(()=>{
      if(released||renewing)return;
      renewing=true;
      void this.command(renewScript,keys,[token,String(leaseMs)]).then(value=>{
        if(value!==1)controller.abort(new Error("AI_LEASE_LOST"));
      }).catch(()=>controller.abort(new Error("AI_LEASE_LOST"))).finally(()=>{renewing=false;});
    },Math.max(100,Math.floor(leaseMs/3)));
    timer.unref();
    const release=async()=>{
      if(released)return;
      released=true;
      adjust("ai.active_local_leases",-1);
      clearInterval(timer);
      try{await this.command(releaseScript,keys,[token]);}catch{/* Lease expiry recovers capacity. */}
    };
    if(signal?.aborted){await release();signal.throwIfAborted();}
    return {signal:controller.signal,release};
  }
}

// Single-process development mode uses the same admission policies.
export class LocalAiAdmission implements AdmissionCoordinator {
  private active=0;
  private users=new Map<string,number>();
  private buckets=new Map<string,{tokens:number;at:number}>();
  constructor(private options:Options){}
  async acquire(userId:string,signal?:AbortSignal):Promise<AdmissionLease>{
    signal?.throwIfAborted();
    const now=Date.now(),{burst,refillPerSecond,global,perUser}=this.options;
    const prior=this.buckets.get(userId)??{tokens:burst,at:now};
    const tokens=Math.min(burst,prior.tokens+(now-prior.at)*refillPerSecond/1000);
    if(tokens<1)throw new AiAdmissionError("AI_RATE_LIMITED",Math.ceil((1-tokens)/refillPerSecond));
    if((this.users.get(userId)??0)>=perUser)throw new AiConcurrencyLimitError();
    if(this.active>=global)throw new AiAdmissionError("AI_OVERLOADED",1);
    for(const [id,bucket] of this.buckets)if(now-bucket.at>burst/refillPerSecond*1000)this.buckets.delete(id);
    this.buckets.set(userId,{tokens:tokens-1,at:now});
    adjust("ai.active_local_leases",1); count("ai.admitted");
    this.active++;this.users.set(userId,(this.users.get(userId)??0)+1);
    let released=false;
    return {signal:new AbortController().signal,release:async()=>{
      if(released)return;released=true;this.active--;adjust("ai.active_local_leases",-1);
      const remaining=(this.users.get(userId)??1)-1;
      if(remaining)this.users.set(userId,remaining);else this.users.delete(userId);
    }};
  }
}

let shared:AdmissionCoordinator|undefined;
export function getAiAdmission(){
  if(shared)return shared;
  const options={perUser:env.AI_MAX_CONCURRENT_REQUESTS_PER_USER,global:env.AI_GLOBAL_CONCURRENCY,
    burst:env.AI_RATE_BURST,refillPerSecond:env.AI_RATE_PER_MINUTE/60,leaseMs:env.AI_LEASE_MS};
  if(env.REDIS_URL){
    const redis=createClient({url:env.REDIS_URL,disableOfflineQueue:true,commandsQueueMaxLength:128,socket:{connectTimeout:2000}});
    redis.on("error",()=>console.error("AI admission Redis unavailable"));
    void redis.connect().catch(()=>undefined);
    shared=new RedisAiAdmission(redis,options);
  }else if(env.NODE_ENV==="production"){
    shared={acquire:async()=>{throw new AiAdmissionError("AI_COORDINATION_UNAVAILABLE",2);}};
  }else shared=new LocalAiAdmission(options);
  return shared;
}
