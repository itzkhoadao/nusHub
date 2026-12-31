import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {readFile,writeFile} from "node:fs/promises";
import {gzipSync} from "node:zlib";
import {chromium} from "@playwright/test";

const base="http://127.0.0.1:5510";
const routes=["/","/discover","/saved","/modules","/groups","/chat","/assistant","/profile"];
const username="quality_"+randomUUID().slice(0,8),password=randomUUID()+randomUUID();
async function call(path,method="GET",body,token){
  const response=await fetch(base+path,{method,headers:{"Content-Type":"application/json","Idempotency-Key":randomUUID(),...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  assert.ok(response.ok,`${method} ${path}: ${response.status}`);
  return response.status===204?null:response.json();
}
const account=await call("/api/auth/register","POST",{username,email:username+"@example.test",password});
const browser=await chromium.launch();
const results=[];
try{
  for(const viewport of [{width:1280,height:800},{width:390,height:844}]){
    for(const route of routes){
      const context=await browser.newContext({viewport,reducedMotion:"reduce"});
      try{
        await context.route("**/*",r=>new URL(r.request().url()).origin===base?r.continue():r.abort());
        await context.addInitScript(({user,token})=>{
          sessionStorage.setItem("token",token);sessionStorage.setItem("user",JSON.stringify(user));
          window.qualityLayoutShift=0;
          new PerformanceObserver(list=>{for(const entry of list.getEntries())if(!entry.hadRecentInput)window.qualityLayoutShift+=entry.value;}).observe({type:"layout-shift",buffered:true});
        },account);
        const page=await context.newPage();
        await page.goto(base+route,{waitUntil:"load"});
        await page.locator("main").waitFor();
        await page.waitForFunction(()=>performance.getEntriesByType("resource").some(entry=>entry.name.includes("/assets/")&&entry.name.endsWith(".js")));
        await page.waitForTimeout(350);
        const snapshot=await page.locator("body").ariaSnapshot();
        const unnamed=snapshot.split("\n").filter(line=>/^\s*- (button|link|textbox|checkbox|combobox)(?: \[.*\])?:?\s*$/.test(line));
        assert.equal(await page.locator("main:visible").count(),1,route+" main landmark");
        const overflow=await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1);
        if(route!=="/assistant"){
          const skip=page.getByRole("link",{name:"Skip to content"});
          if(await skip.count()){
            await page.keyboard.press("Tab");
            assert.equal(await page.evaluate(()=>document.activeElement.textContent?.trim()),"Skip to content");
            await page.keyboard.press("Enter");
            assert.equal(await page.evaluate(()=>document.activeElement.id),"main-content");
          }
        }
        let interactionMs=null;
        if(route==="/discover"){
          const input=page.getByLabel("Search all community content");
          await input.fill("software engineering");
          const started=performance.now();
          await page.getByRole("button",{name:"Search",exact:true}).click();
          await page.getByRole("link",{name:/CS2103T.*demo fixture/}).waitFor();
          interactionMs=performance.now()-started;
        }
        const perf=await page.evaluate(()=>{
          const nav=performance.getEntriesByType("navigation")[0];
          const resources=performance.getEntriesByType("resource").filter(entry=>entry.name.includes("/assets/"));
          return {navigationMs:nav.duration,wireAssetBytes:resources.reduce((sum,entry)=>sum+entry.encodedBodySize,0),assetPaths:[...new Set(resources.map(entry=>new URL(entry.name).pathname))],layoutShift:window.qualityLayoutShift};
        });
        const {assetPaths,...measurements}=perf;
        let jsBytes=0,assetBytes=0;
        for(const path of assetPaths){
          assert.match(path,/^\/assets\/[A-Za-z0-9_.-]+$/);
          const bytes=await readFile(new URL("../dist"+path,import.meta.url));
          const size=gzipSync(bytes).length;
          assetBytes+=size;
          if(path.endsWith(".js"))jsBytes+=size;
        }
        results.push({route,width:viewport.width,overflow,unnamedControls:unnamed,interactionMs,...measurements,jsBytes,assetBytes,assetPaths});
      }finally{await context.close();}
    }
  }
}finally{await browser.close();await call("/api/privacy/account","DELETE",{password,confirmation:"DELETE"},account.token);}
const budgets={jsBytes:210000,assetBytes:280000,layoutShift:0.1};
console.log(JSON.stringify(results,null,2));
// Timing is reported but not gated: CI runners and machine load vary.
for(const row of results){
  assert.equal(row.overflow,false,`${row.route} at ${row.width}: horizontal overflow`);
  assert.equal(row.unnamedControls.length,0,`${row.route}: unnamed controls`);
  assert.ok(row.jsBytes>0&&row.jsBytes<=budgets.jsBytes,`${row.route}: JavaScript budget (${row.jsBytes})`);
  assert.ok(row.assetBytes<=budgets.assetBytes,`${row.route}: asset budget (${row.assetBytes})`);
  assert.ok(row.layoutShift<=budgets.layoutShift,`${row.route}: layout shift budget`);
}
const report={budgets,scope:"loopback compiled assets, cold Chromium contexts, 350ms bounded observation, reproducible gzip size; wire bytes separately reported",results};
if(process.argv[2])await writeFile(process.argv[2],JSON.stringify(report,null,2)+"\n");
