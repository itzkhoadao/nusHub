import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import AuthLayout from "../components/auth/AuthLayout";
import { apiUrl, mutationFetch } from "../utils/api";

export default function RecoveryPage({reset=false}:{reset?:boolean}){
  const [token]=useState(()=>new URLSearchParams(window.location.hash.slice(1)).get("token")??"");
  const [value,setValue]=useState("");
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const [done,setDone]=useState(false);
  async function submit(event:FormEvent){
    event.preventDefault();setBusy(true);setMessage("");
    try{
      const response=await mutationFetch(apiUrl("/api/auth/"+(reset?"reset-password":"forgot-password")),{
        method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify(reset?{token,password:value}:{email:value}),
      });
      if(!response.ok){const body=await response.json();throw new Error(body.error??"Recovery failed");}
      setDone(true);setValue("");setMessage(reset?"Password updated. Sign in with your new password.":"If the account is eligible, a recovery link will be sent.");
      if(reset)window.history.replaceState(null,"",window.location.pathname);
    }catch(error){setMessage(error instanceof Error?error.message:"Recovery failed");}
    finally{setBusy(false);}
  }
  return <AuthLayout><section className="rounded-lg border border-slate-200 bg-white p-7">
    <h1 className="text-2xl font-bold text-primary">{reset?"Reset password":"Recover your account"}</h1>
    {!done&&<form className="mt-5 space-y-4" onSubmit={submit}>
      <label className="block">{reset?"New password (at least 12 characters)":"Email address"}
        <input className="app-input" required type={reset?"password":"email"} minLength={reset?12:undefined} maxLength={reset?72:254} value={value} onChange={e=>setValue(e.target.value)} autoComplete={reset?"new-password":"email"}/>
      </label>
      <button disabled={busy||(reset&&!token)} className="app-button-primary px-4 py-2">{reset?"Update password":"Request recovery link"}</button>
      {reset&&!token&&<p>Open the link from your recovery email.</p>}
    </form>}
    {message&&<p role="status" className="mt-4">{message}</p>}
    <Link className="mt-4 block text-primary underline" to="/login">Back to login</Link>
  </section></AuthLayout>;
}
