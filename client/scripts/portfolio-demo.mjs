import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";

const base="http://127.0.0.1:5510";
const recording=process.env.RECORD_PORTFOLIO==="true";
const output=fileURLToPath(new URL(recording?"../../docs/portfolio/":"../../.local-tools/portfolio/",import.meta.url));
const recordings=fileURLToPath(new URL("../../.local-tools/portfolio-recordings/",import.meta.url));
const accounts=[];
const runId=randomUUID().slice(0,6);
let browser,context,post,group,conversationId;
const require=createRequire(new URL("../../server/package.json",import.meta.url));
const {Pool}=require("pg");
const pool=new Pool({connectionString:"postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test"});
const results={synthetic:true,localOnly:true,checks:[]};
async function call(path,method="GET",body,account,status=200){
  const response=await fetch(base+path,{method,headers:{"Content-Type":"application/json","Idempotency-Key":randomUUID(),...(account?{Authorization:`Bearer ${account.token}`}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  assert.equal(response.status,status,`${method} ${path}`);
  return response.status===204?null:response.json();
}
async function capture(page,name){
  await page.screenshot({path:output+name+".png"});
  if(recording)await page.waitForTimeout(4000);
}
try{
  await mkdir(output,{recursive:true});
  if(recording)await mkdir(recordings,{recursive:true});
  for(let i=0;i<2;i++){
    const username="demo_"+randomUUID().slice(0,8),password=randomUUID()+randomUUID();
    const account=await call("/api/auth/register","POST",{username,email:username+"@example.test",password});
    accounts.push({...account,password});
  }
  const [a,b]=accounts;
  const now=new Date();const year=now.getMonth()>=7?now.getFullYear():now.getFullYear()-1;const academicYear=`${year}-${year+1}`;
  const catalog=await call(`/api/modules/${academicYear}?search=CS2103T`);
  assert.equal(catalog.source.synthetic,true);
  await call(`/api/follows/modules/${academicYear}/CS2103T`,"PUT",undefined,a);
  post=await call("/api/posts","POST",{title:"Portfolio fixture: software engineering study tips "+runId,content:"Synthetic demonstration discussion about writing maintainable software and reviewing pull requests.",topic:"Modules",module_code:"CS2103T",module_year:academicYear},b);
  group=await call("/api/groups","POST",{name:"Portfolio fixture: software engineering study group "+runId,module_code:"CS2103T",description:"Synthetic collaboration group"},b,201);
  browser=await chromium.launch();
  context=await browser.newContext({viewport:{width:1280,height:800},reducedMotion:"reduce",...(recording?{recordVideo:{dir:recordings,size:{width:1280,height:800}}}:{})});
  await context.route("**/*",route=>new URL(route.request().url()).origin===base?route.continue():route.abort());
  await context.addInitScript(({user,token})=>{sessionStorage.setItem("token",token);sessionStorage.setItem("user",JSON.stringify(user));},{user:a.user,token:a.token});
  const page=await context.newPage();
  await page.goto(base+"/discover");
  await page.getByRole("link",{name:post.title,exact:true}).waitFor();
  await page.getByLabel("Search all community content").fill("software engineering");
  await page.getByRole("button",{name:"Search",exact:true}).click();
  await page.locator(`a[href="/groups/${group.id}"]`).waitFor();
  await page.getByRole("link",{name:/CS2103T.*demo fixture/}).waitFor();
  await capture(page,"01-discovery");
  const result=page.getByRole("link",{name:post.title,exact:true}).first();
  await result.locator("..").locator("..").getByRole("button",{name:"Bookmark",exact:true}).click();
  await result.locator("..").locator("..").getByRole("button",{name:"Remove bookmark"}).waitFor();
  await page.goto(base+"/saved");
  await page.getByRole("link",{name:post.title,exact:true}).waitFor();
  await page.getByRole("checkbox",{name:"Upvotes"}).click();
  await page.getByText("Preferences saved.").waitFor();
  await page.reload();
  await expect(page.getByRole("checkbox",{name:"Upvotes"})).not.toBeChecked();
  await capture(page,"02-saved");
  await page.goto(base+`/modules/${academicYear}/CS2103T`);
  await page.getByRole("heading",{name:"Synthetic course facts"}).waitFor();
  await page.getByRole("button",{name:"Unfollow module"}).waitFor();
  await capture(page,"03-module");
  const conversation=await call("/api/conversations/direct/"+b.user.id,"POST",undefined,a);
  conversationId=conversation.conversation.id;
  const path=`/api/conversations/${conversationId}/messages`;
  const message=await call(path,"POST",{body:"Synthetic demo: reliable messaging across API replicas."},b,201);
  await page.goto(base+"/chat/"+conversation.conversation.id);
  await page.locator(".chat-message-body").filter({hasText:message.body}).waitFor();
  await capture(page,"04-chat");
  await page.goto(base+"/assistant");
  await page.getByText("Official source availability",{exact:true}).click();
  await page.getByText("NUS Registrar Academic Calendar",{exact:true}).waitFor();
  await capture(page,"05-assistant");
  const metrics=await call("/local-operations/data");
  assert.equal(metrics.length,3);assert.ok(metrics.every(item=>item.status!=="unavailable"));
  await page.goto(base+"/local-operations");
  await page.getByRole("heading",{name:"Message worker"}).waitFor();
  await capture(page,"06-operations");
  const video=page.video();await context.close();context=undefined;
  if(video)await video.saveAs(output+"portfolio-demo.webm");
  results.checks=["synthetic catalogue","unified search","followed recommendation","bookmark persistence","notification preference persistence","module fact labeling","committed chat history","source availability","three process metrics"];
}catch(error){
  console.error("Portfolio journey failed:",error);
  throw error;
}finally{
  const errors=[];
  const cleanup=async operation=>{try{await operation();}catch(error){errors.push(error);}};
  await cleanup(async()=>context?.close());
  await cleanup(async()=>browser?.close());
  if(post&&accounts[1])await cleanup(()=>call("/api/posts/"+post.id,"DELETE",undefined,accounts[1]));
  if(group&&accounts[1])await cleanup(()=>pool.query("DELETE FROM study_groups WHERE id=$1 AND creator_id=$2",[group.id,accounts[1].user.id]));
  if(conversationId)await cleanup(()=>pool.query("DELETE FROM conversations WHERE id=$1",[conversationId]));
  for(const account of accounts)await cleanup(async()=>{
    await call("/api/privacy/account","DELETE",{password:account.password,confirmation:"DELETE"},account,204);
    await call("/api/privacy/blocks","GET",undefined,account,401);
  });
  await pool.end();
  if(errors.length) throw new AggregateError(errors,"Synthetic demo cleanup failed");
}
results.cleanedAccounts=accounts.length;
await writeFile(output+"acceptance.json",JSON.stringify(results,null,2)+"\n");
console.log(JSON.stringify(results,null,2));
