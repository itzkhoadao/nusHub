import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import { apiUrl, mutationFetch } from "../utils/api";
import { clearAuthSession, getAuthToken } from "../utils/authStorage";
import { disconnectChatSocket } from "../utils/socket";

type Block={blocked_id:string;username:string};
type Report={id:string;target_type:string;reason:string;details:string|null;content_snapshot:string;status:string;immediate_risk:boolean};

async function safetyRequest(path:string,method="GET",body?:unknown){
  const init={method,headers:{Authorization:"Bearer "+getAuthToken(),"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)};
  const response=await (method==="GET"?fetch(apiUrl(path),init):mutationFetch(apiUrl(path),init));
  if(!response.ok){const result=await response.json();throw new Error(result.error??"Request failed");}
  return response.status===204?null:response.json();
}
export function BlockAccountButton({userId}:{userId:string}){
  const [status,setStatus]=useState("");
  return <div><button className="profile-action-secondary px-4 py-2" type="button" onClick={async()=>{
    try{await safetyRequest("/api/privacy/blocks/"+userId,"PUT");setStatus("Account blocked. Manage blocks in Privacy settings.");}
    catch(error){setStatus(String(error instanceof Error?error.message:error));}
  }}>Block account</button>{status&&<p role="status">{status}</p>}</div>;
}
export default function PrivacyPage(){
  const [blocks,setBlocks]=useState<Block[]|null>(null);
  const [reports,setReports]=useState<Report[]|null>(null);
  const [reason,setReason]=useState("");
  const [password,setPassword]=useState("");
  const [confirmation,setConfirmation]=useState("");
  const [message,setMessage]=useState("");
  const navigate=useNavigate();
  const queryClient=useQueryClient();
  async function action(work:()=>Promise<void>){
    setMessage("");try{await work();}catch(error){setMessage(error instanceof Error?error.message:"Request failed");}
  }
  return <main className="mx-auto max-w-3xl space-y-6 p-6">
    <Link className="text-primary underline" to="/profile">Back to profile</Link>
    <h1 className="text-3xl font-bold text-primary">Privacy and safety</h1>
    <section className="rounded-lg border p-4 space-y-3">
      <h2 className="text-xl font-semibold">Blocked accounts</h2>
      <button className="app-button-primary px-4 py-2" onClick={()=>void action(async()=>setBlocks((await safetyRequest("/api/privacy/blocks")).blocks))}>Load blocked accounts</button>
      {blocks?.length===0&&<p>No blocked accounts.</p>}
      {blocks?.map(block=><div key={block.blocked_id} className="flex justify-between"><span>{block.username}</span><button className="underline" onClick={()=>void action(async()=>{await safetyRequest("/api/privacy/blocks/"+block.blocked_id,"DELETE");setBlocks(current=>current?.filter(item=>item.blocked_id!==block.blocked_id)??[]);})}>Unblock</button></div>)}
    </section>
    <section className="rounded-lg border p-4 space-y-3">
      <h2 className="text-xl font-semibold">Moderation</h2>
      <button className="app-button-primary px-4 py-2" onClick={()=>void action(async()=>setReports((await safetyRequest("/api/moderation/reports")).reports))}>Open moderator queue</button>
      {reports&&<><label>Resolution reason<input className="app-input" value={reason} onChange={event=>setReason(event.target.value)}/></label>
      {reports.map(report=><article key={report.id} className="border-t py-3"><strong>{report.reason} · {report.status}</strong>{report.immediate_risk&&<p>Immediate risk reported</p>}<p>{report.content_snapshot}</p><p>{report.details}</p>{["pending","reviewing"].includes(report.status)&&["reviewing","resolved","dismissed"].map(status=><button className="mr-3 underline" disabled={!reason.trim()} key={status} onClick={()=>void action(async()=>{await safetyRequest("/api/moderation/reports/"+report.id,"PATCH",{status,reason});setReports(current=>current?.map(item=>item.id===report.id?{...item,status}:item)??[]);})}>{status}</button>)}</article>)}</>}
    </section>
    <section className="rounded-lg border border-red-300 p-4 space-y-3">
      <h2 className="text-xl font-semibold">Delete account</h2>
      <p>Shared posts and messages remain anonymized. Personal profile, AI history and owned attachments are removed from the app. Moderation records may be retained.</p>
      <form className="space-y-3" onSubmit={event=>{event.preventDefault();void action(async()=>{await safetyRequest("/api/privacy/account","DELETE",{password,confirmation});disconnectChatSocket();clearAuthSession();queryClient.clear();navigate("/login");});}}>
        <label className="block">Password<input className="app-input" type="password" required value={password} onChange={e=>setPassword(e.target.value)}/></label>
        <label className="block">Type DELETE to confirm<input className="app-input" required value={confirmation} onChange={e=>setConfirmation(e.target.value)}/></label>
        <button className="app-button-primary px-4 py-2" disabled={confirmation!=="DELETE"||!password}>Delete my account</button>
      </form>
    </section>
    {message&&<p role="alert">{message}</p>}
  </main>;
}
