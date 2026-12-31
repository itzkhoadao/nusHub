import http from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const root=fileURLToPath(new URL("../",import.meta.url));
const metricsToken=randomBytes(32).toString("hex");
const fixtureSecret=randomBytes(32).toString("hex");
const children=[];
const origin="http://127.0.0.1:5510";
const shared={...process.env,NODE_ENV:"test",DATABASE_URL:"postgresql://nushub_test:local_fixture_only@127.0.0.1:55433/nushub_integration_test",
  REDIS_URL:"redis://127.0.0.1:56379",JWT_SECRET:fixtureSecret,CLIENT_URL:origin,TRUST_PROXY_HOPS:"0",AI_ENABLED:"false",
  METRICS_TOKEN:metricsToken,OTEL_METRICS_URL:process.env.LOCAL_OTEL_METRICS_URL??"",OTEL_TRACES_URL:"",GOOGLE_CLIENT_ID:"",REGISTRATION_MODE:"open",LOCAL_DEMO_CATALOGUE:"true",GEMINI_API_KEY:"",RECOVERY_MAIL_URL:"",RECOVERY_MAIL_TOKEN:"",ACCOUNT_FILE_CLEANUP_ENABLED:"false",
  R2_ACCOUNT_ID:"",R2_ACCESS_KEY_ID:"",R2_SECRET_ACCESS_KEY:"",R2_BUCKET_NAME:"",R2_PUBLIC_BASE_URL:""};
function launch(cwd,args,extra={}){
  const child=spawn(process.execPath,args,{cwd:root+cwd,env:{...shared,...extra},stdio:"inherit"});
  children.push(child);return child;
}
const apiPorts=[5511,5512];
for(const port of apiPorts)launch("server",["--import","tsx","database/communityBrowserServer.ts"],{PORT:String(port)});
launch("server",["--import","tsx","messageWorker.ts"],{WORKER_METRICS_PORT:"5514"});
const clientArgs=["node_modules/vite/bin/vite.js",...(process.env.LOCAL_DEMO_COMPILED==="true"?["preview"]:[]),"--host","127.0.0.1","--port","5513","--strictPort"];
launch("client",clientArgs,{VITE_API_URL:origin,VITE_GOOGLE_CLIENT_ID:"",VITE_SOCKET_WEBSOCKET_ONLY:process.env.LOCAL_SOCKET_POLLING==="true"?"false":"true"});
let cursor=0;
const backend=()=>apiPorts[cursor++%apiPorts.length];
const socketAffinities=new Map();
// Engine.IO sessions require the same replica during polling and upgrade.
function socketBackend(path){const sid=new URL(path,origin).searchParams.get("sid");return sid&&socketAffinities.get(sid)||backend();}
const isApi=path=>/^\/(api|health|socket\.io)(\/|\?|$)/.test(path);
const proxy=http.createServer(async(req,res)=>{
  if(req.url==="/local-operations"){
    res.setHeader("Content-Type","text/html; charset=utf-8");
    res.end(`<!doctype html><title>NUSHub local operations</title><style>body{font:16px system-ui;max-width:1000px;margin:40px auto;background:#f4f7fb;color:#17283e}article{background:white;padding:20px;margin:10px;border-radius:12px}pre{white-space:pre-wrap}h1{margin-bottom:6px}</style><h1>NUSHub operations</h1><p>Loopback demo only. Two API replicas, shared database and worker.</p><div id="metrics"></div><script>async function refresh(){try{const data=await(await fetch('/local-operations/data')).json();document.querySelector('#metrics').replaceChildren(...data.map((item,i)=>{const card=document.createElement('article');const heading=document.createElement('h2');heading.textContent=i===2?'Message worker':'API '+(i+1);const body=document.createElement('pre');body.textContent=JSON.stringify(item,null,2);card.append(heading,body);return card}))}catch{document.querySelector('#metrics').textContent='Metrics unavailable'}}refresh();setInterval(refresh,3000)</script>`);
    return;
  }
  if(req.url==="/local-operations/data"){
    const result=await Promise.all([...apiPorts,5514].map(async port=>{
      try{return await(await fetch("http://127.0.0.1:"+port+"/internal/metrics",{headers:{Authorization:"Bearer "+metricsToken},signal:AbortSignal.timeout(2000)})).json();}
      catch{return {status:"unavailable"};}
    }));
    res.setHeader("Content-Type","application/json");res.setHeader("Cache-Control","no-store");res.end(JSON.stringify(result));return;
  }
  if(req.url?.startsWith("/internal/")){res.writeHead(404).end();return;}
  const targetPort=req.url?.startsWith("/socket.io")?socketBackend(req.url):isApi(req.url??"")?backend():5513;
  const target=http.request({host:"127.0.0.1",port:targetPort,path:req.url,method:req.method,headers:req.headers},upstream=>{
    if(req.url?.startsWith("/socket.io") && !new URL(req.url,origin).searchParams.has("sid") && req.method==="GET"){
      const chunks=[];upstream.on("data",chunk=>chunks.push(chunk));upstream.on("end",()=>{const body=Buffer.concat(chunks);try{const handshake=JSON.parse(body.toString().slice(1));if(handshake.sid)socketAffinities.set(handshake.sid,targetPort);if(socketAffinities.size>10000)socketAffinities.delete(socketAffinities.keys().next().value);}catch{}res.writeHead(upstream.statusCode??502,upstream.headers);res.end(body);});
    }else{res.writeHead(upstream.statusCode??502,upstream.headers);upstream.pipe(res);}
  });
  req.on("aborted",()=>target.destroy());
  target.on("error",()=>{if(!res.headersSent)res.writeHead(502);res.end();});
  req.pipe(target);
});
// WebSocket upgrades reuse the Engine.IO session affinity, when present.
proxy.on("upgrade",(req,socket,head)=>{
  socket.on("error",()=>socket.destroy());
  const port=req.url?.startsWith("/socket.io")?socketBackend(req.url):5513;
  const target=http.request({host:"127.0.0.1",port,path:req.url,method:req.method,headers:req.headers});
  target.on("upgrade",(response,upstream,upstreamHead)=>{
    upstream.on("error",()=>socket.destroy());
    socket.on("close",()=>upstream.destroy());
    upstream.on("close",()=>socket.destroy());
    socket.write("HTTP/1.1 101 Switching Protocols\r\n"+Object.entries(response.headers).map(([k,v])=>k+": "+v).join("\r\n")+"\r\n\r\n");
    if(head.length)upstream.write(head);if(upstreamHead.length)socket.write(upstreamHead);
    upstream.pipe(socket);socket.pipe(upstream);
  });
  target.on("error",()=>socket.destroy());target.end();
});
proxy.listen(5510,"127.0.0.1",()=>console.log("Local demo: "+origin+" | "+origin+"/local-operations"));
for(const event of ["SIGINT","SIGTERM"])process.once(event,()=>{proxy.close();for(const child of children)child.kill();});
