import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
const require=createRequire(new URL("../client/package.json",import.meta.url));
const {chromium,expect}=require("@playwright/test");
if(process.env.CONFIRM_PRODUCTION_SYNTHETIC!=="true")throw new Error("Production synthetic approval required");
const api="https://nushub.onrender.com",web="https://nushub.vercel.app";
const username="synthetic_"+randomUUID().slice(0,9),email=username+"@example.test",password=randomUUID()+randomUUID().slice(0,6);
let token,browser;
async function apiCall(path,method,body,auth){
  return fetch(api+path,{method,headers:{Origin:web,"Content-Type":"application/json","Idempotency-Key":randomUUID(),...(auth?{Authorization:"Bearer "+auth}:{})},body:body===undefined?undefined:JSON.stringify(body),signal:AbortSignal.timeout(90000)});
}
try{
  const registration=await apiCall("/api/auth/register","POST",{username,email,password});
  assert.equal(registration.status,200);token=(await registration.json()).token;
  browser=await chromium.launch({headless:true});
  for(const mobile of [false,true]){
    const context=await browser.newContext(mobile?{viewport:{width:390,height:844},isMobile:true,hasTouch:true,deviceScaleFactor:2}:{viewport:{width:1280,height:800}});
    try{
      // Avoid provider calls and third-party analytics during this small smoke.
      await context.route("**/*",route=>{const url=new URL(route.request().url());return [new URL(api).origin,new URL(web).origin].includes(url.origin)?route.continue():route.abort();});
      const page=await context.newPage();
      await page.goto(web+"/login");
      await page.getByPlaceholder("you@u.nus.edu").fill(email);
      await page.getByPlaceholder("Enter your password").fill(password);
      await page.getByRole("button",{name:"Log in",exact:true}).click();
      await page.waitForURL(/\/onboarding|\/$/);
      const session=await page.evaluate(()=>sessionStorage.getItem("token"));assert.ok(session);
      await page.goto(web+"/assistant");
      await page.getByText("Official source availability",{exact:true}).click();
      await page.getByText("NUS Registrar Academic Calendar",{exact:true}).waitFor();
      await page.getByText("It is safely disabled in this environment.",{exact:false}).waitFor();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth+1));
      await page.goto(web+"/privacy");
      await page.getByRole("button",{name:"Load blocked accounts"}).click();
      await expect(page.getByText("No blocked accounts.")).toBeVisible();
      console.log((mobile?"Mobile":"Desktop")+" production browser sign-in, source status and privacy passed");
    }finally{await context.close();}
  }
}finally{
  await browser?.close();
  if(token){
    const result=await apiCall("/api/privacy/account","DELETE",{password,confirmation:"DELETE"},token);
    assert.equal(result.status,204);
    assert.equal((await apiCall("/api/privacy/blocks","GET",undefined,token)).status,401);
    console.log("Synthetic browser account deleted and session revoked");
  }
}
