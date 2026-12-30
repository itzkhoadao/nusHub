import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";

const api="https://nushub.onrender.com";
const web="https://nushub.vercel.app";
if(process.env.CONFIRM_PRODUCTION_SYNTHETIC!=="true")throw new Error("Set CONFIRM_PRODUCTION_SYNTHETIC=true for explicitly approved production smoke testing");
const accounts=[];
const outcomes=[];
let createdPost;
async function call(path,method="GET",body,token){
  const response=await fetch(api+path,{method,headers:{Origin:web,"Content-Type":"application/json","Idempotency-Key":randomUUID(),...(token?{Authorization:"Bearer "+token}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
  const data=await response.json().catch(()=>null);
  return {status:response.status,data,retryAfter:response.headers.get("retry-after")};
}
function expectStatus(result,status,label){
  outcomes.push({label,status:result.status,expected:status,...(result.status===429?{retryAfter:result.retryAfter}: {})});
  assert.equal(result.status,status,label);
  return result.data;
}
async function main(){
  try{
    for(let i=0;i<2;i++){
      const username="synthetic_"+randomUUID().slice(0,10);
      const password=randomUUID()+randomUUID().slice(0,7);
      const email=username+"@example.test";
      const result=await call("/api/auth/register","POST",{username,email,password});
      const account=expectStatus(result,200,"synthetic registration "+(i+1));
      accounts.push({id:account.user.id,token:account.token,password});
    }
    const [a,b]=accounts;
    const availability=expectStatus(await call("/api/ai/health","GET",undefined,a.token),503,"AI disabled");
    assert.equal(availability.enabled,false);
    const sources=expectStatus(await call("/api/ai/sources","GET",undefined,a.token),200,"source availability");
    assert.ok(Array.isArray(sources.sources));
    expectStatus(await call("/api/posts","GET",undefined,a.token),200,"forum feed");
    expectStatus(await call("/api/moderation/reports","GET",undefined,a.token),403,"moderation forbidden");
    const marker="Synthetic deployment check "+randomUUID().slice(0,8);
    const post=expectStatus(await call("/api/posts","POST",{title:marker,content:"Temporary automated test record.",topic:"General"},a.token),200,"create synthetic post");
    createdPost=post.id;
    const discovery=expectStatus(await call("/api/discovery/search?q="+encodeURIComponent(marker),"GET",undefined,a.token),200,"discovery search");
    assert.ok(discovery.posts.some(item=>item.id===createdPost));
    expectStatus(await call("/api/discovery/bookmarks/"+createdPost,"PUT",undefined,b.token),200,"bookmark synthetic post");
    const saved=expectStatus(await call("/api/discovery/bookmarks","GET",undefined,b.token),200,"bookmark persistence");
    assert.ok(saved.posts.some(item=>item.id===createdPost));
    const preferences={upvotes:false,comments:true,replies:false};
    expectStatus(await call("/api/discovery/preferences","PUT",preferences,b.token),200,"save notification preferences");
    assert.deepEqual(expectStatus(await call("/api/discovery/preferences","GET",undefined,b.token),200,"read notification preferences"),preferences);
    expectStatus(await call("/api/posts/"+createdPost,"DELETE",undefined,a.token),200,"delete synthetic post");
    createdPost=undefined;
    const direct=expectStatus(await call("/api/conversations/direct/"+b.id,"POST",undefined,a.token),200,"direct conversation");
    const messagePath="/api/conversations/"+direct.conversation.id+"/messages";
    expectStatus(await call(messagePath,"GET",undefined,b.token),200,"authorized history");
    expectStatus(await call("/api/privacy/blocks/"+a.id,"PUT",undefined,b.token),204,"block synthetic account");
    expectStatus(await call(messagePath,"POST",{body:"synthetic blocked message"},a.token),403,"blocked direct send");
    expectStatus(await call("/api/privacy/blocks/"+a.id,"DELETE",undefined,b.token),204,"unblock");
  }finally{
    if(createdPost&&accounts[0])await call("/api/posts/"+createdPost,"DELETE",undefined,accounts[0].token);
    for(const account of accounts){
      expectStatus(await call("/api/privacy/account","DELETE",{password:account.password,confirmation:"DELETE"},account.token),204,"synthetic account cleanup");
      expectStatus(await call("/api/privacy/blocks","GET",undefined,account.token),401,"revoked synthetic session");
    }
    console.log(JSON.stringify(outcomes,null,2));
  }
}
await main();
