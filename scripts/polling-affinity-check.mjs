import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {once} from "node:events";
import {setTimeout as sleep} from "node:timers/promises";
const require=createRequire(new URL("../client/package.json",import.meta.url));
const {io}=require("socket.io-client");
const base="http://127.0.0.1:5510";
const identities=[];
let sockets=[];
async function call(path,method,body,token){return fetch(base+path,{method,headers:{"Idempotency-Key":randomUUID(),"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:body===undefined?undefined:JSON.stringify(body)});}
try{
  for(let i=0;i<2;i++){
    const username="polling_"+randomUUID().slice(0,8),password=randomUUID();
    const response=await call("/api/auth/register","POST",{username,email:username+"@example.test",password});
    assert.equal(response.status,200);identities.push({...await response.json(),password});
  }
  for(const identity of identities){
    const socket=io(base,{auth:{token:identity.token},transports:["polling"],upgrade:false,autoConnect:false});
    sockets.push(socket);const connected=once(socket,"connect");socket.connect();
    await Promise.race([connected,sleep(10000,undefined,{ref:false}).then(()=>{throw new Error("Polling handshake failed");})]);
  }
  const direct=await call("/api/conversations/direct/"+identities[1].user.id,"POST",undefined,identities[0].token);
  assert.equal(direct.status,200);
  const conversation=(await direct.json()).conversation.id;
  const noticePromise=once(sockets[1],"message:new");
  const message=await call("/api/conversations/"+conversation+"/messages","POST",{body:"polling fixture"},identities[0].token);
  assert.equal(message.status,201);const saved=await message.json();
  const [notice]=await Promise.race([noticePromise,sleep(10000,undefined,{ref:false}).then(()=>{throw new Error("Polling delivery timeout");})]);
  assert.equal(notice.id,saved.id);
  assert.deepEqual(Object.keys(notice).sort(),["conversation_id","id","sequence"]);
  console.log("Sticky polling proxy passed: two authenticated polling clients, cross-replica notice, and content-free payload");
}finally{
  for(const socket of sockets)socket.disconnect();
  for(const identity of identities)await call("/api/privacy/account","DELETE",{password:identity.password,confirmation:"DELETE"},identity.token);
}
