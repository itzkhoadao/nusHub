import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import AppShell from "../components/layout/AppShell";
import { getStoredUser } from "../utils/authStorage";
import { communityRead,currentAcademicYear,followsKey,getFollows,modulePath,setFollow } from "../utils/moduleApi";

type ModuleFact={moduleCode:string;title:string;description:string;moduleCredit:string|number;department?:string;faculty?:string;
  prerequisite?:string;prerequisiteRule?:string;prereqTree?:unknown;preclusion?:string;corequisite?:string;semesters:{semester:number;examDate?:string}[]};
type Source={url:string;fetchedAt:string;stale:boolean;synthetic?:boolean};
type FactResponse={status:"found";module:ModuleFact;source:Source}|{status:"unavailable"|"not_found"};
type ModuleList={status:"found"|"unavailable";modules:{moduleCode:string;title:string;semesters:number[]}[];total:number;source?:Source};
type Group={id:string;name:string;description?:string;member_count:string|number;is_member:boolean};
type Discussion={id:string;title:string;content?:string;username:string;upvotes:number;comment_count:string};
const validCode=/^[A-Z]{1,4}[0-9]{4}[A-Z]{0,2}$/;
function validYear(year:string){return /^[0-9]{4}-[0-9]{4}$/.test(year)&&Number(year.slice(5))===Number(year.slice(0,4))+1;}
function prerequisiteTree(value:unknown):string{
  if(typeof value==="string")return value;
  if(value&&typeof value==="object"){
    const tree=value as {and?:unknown[];or?:unknown[]};
    const children=tree.and??tree.or;
    if(Array.isArray(children))return "("+children.map(prerequisiteTree).join(tree.and?" AND ":" OR ")+")";
  }
  return "";
}

function Directory(){
  const [year,setYear]=useState(currentAcademicYear);
  const [search,setSearch]=useState("");
  const [submitted,setSubmitted]=useState({year:currentAcademicYear(),search:""});
  const list=useQuery({queryKey:["module-list",submitted],queryFn:({signal})=>communityRead<ModuleList>(`/api/modules/${encodeURIComponent(submitted.year)}?search=${encodeURIComponent(submitted.search)}`,signal),retry:false});
  const direct=search.trim().toUpperCase();
  return <div className="space-y-5">
    <section className="app-hero"><h1 className="text-3xl font-bold">Explore NUS modules</h1><p className="mt-2 text-white/80">Find course facts, discussions and study groups by academic year.</p></section>
    <form className="app-section-card flex flex-wrap items-end gap-3" onSubmit={event=>{event.preventDefault();if(validYear(year))setSubmitted({year,search:search.trim()});}}>
      <label className="flex flex-col gap-1">Academic year<input className="app-input" value={year} placeholder="2026-2027" onChange={event=>setYear(event.target.value)}/></label>
      <label className="flex flex-1 flex-col gap-1">Module code or title<input className="app-input" value={search} maxLength={100} placeholder="CS2103T" onChange={event=>setSearch(event.target.value)}/></label>
      <button type="submit" className="app-button-primary" disabled={!validYear(year)}>Search modules</button>
    </form>
    {validYear(year)&&validCode.test(direct)&&<Link className="app-button-secondary" to={modulePath(year,direct)}>Open {direct} directly</Link>}
    {list.isPending&&<p role="status">Loading module catalogue…</p>}
    {(list.isError||list.data?.status==="unavailable")&&<div role="status">The NUSMods catalogue is unavailable. Enter a module code to open its community page. <button className="app-button-secondary" onClick={()=>void list.refetch()}>Retry catalogue</button></div>}
    {list.data?.status==="found"&&<section className="app-section-card space-y-3">
      <p className="text-sm text-app-muted">Showing {list.data.modules.length} of {list.data.total} matches{list.data.source?.synthetic?" · synthetic demonstration catalogue":list.data.source?.stale?" · cached catalogue":""}.</p>
      {list.data.modules.map(item=><Link key={item.moduleCode} className="block rounded-lg border p-3 hover:border-primary" to={modulePath(submitted.year,item.moduleCode)}><strong>{item.moduleCode}</strong> · {item.title}</Link>)}
    </section>}
  </div>;
}

function ModuleDetail({year,code}:{year:string;code:string}){
  const user=getStoredUser();
  const queryClient=useQueryClient();
  const key=followsKey(String(user?.id??"guest"));
  const facts=useQuery({queryKey:["module",year,code],queryFn:({signal})=>communityRead<FactResponse>(`/api/modules/${year}/${code}`,signal),retry:false});
  const groups=useQuery({queryKey:["module-groups",code,user?.id],queryFn:({signal})=>communityRead<Group[]>(`/api/groups?module_code=${code}`,signal)});
  const posts=useQuery({queryKey:["module-posts",year,code,user?.id],queryFn:({signal})=>communityRead<Discussion[]>(`/api/posts?module_year=${year}&module_code=${code}`,signal)});
  const follows=useQuery({queryKey:key,queryFn:getFollows,enabled:Boolean(user?.id)});
  const followed=follows.data?.modules.some(item=>item.module_year===year&&item.module_code===code)??false;
  const mutation=useMutation({mutationFn:()=>setFollow(`modules/${year}/${code}`,!followed),onSuccess:()=>queryClient.invalidateQueries({queryKey:key})});
  const fact=facts.data?.status==="found"?facts.data:null;
  return <div className="space-y-5">
    <Link to="/modules" className="font-semibold text-primary">← All modules</Link>
    <section className="app-hero flex flex-wrap items-center justify-between gap-4">
      <div><div className="text-sm font-semibold text-white/80">Academic year {year}</div><h1 className="text-3xl font-bold">{code}</h1>{fact&&<p className="mt-2 text-white/90">{fact.module.title}</p>}</div>
      {user?.id?<button className="app-button-secondary" type="button" aria-pressed={followed} disabled={follows.isPending||follows.isError||mutation.isPending} onClick={()=>mutation.mutate()}>{followed?"Unfollow module":"Follow module"}</button>:<Link className="app-button-secondary" to="/login">Sign in to follow</Link>}
    </section>
    {(mutation.isError||follows.isError)&&<p role="alert">Could not update or load your follows. Try again.</p>}
    <section className="app-section-card space-y-3">
      <h2 className="text-xl font-bold">{fact?.source.synthetic?"Synthetic course facts":"Course facts from NUSMods"}</h2>
      {facts.isPending&&<p role="status">Loading course facts…</p>}
      {(facts.isError||facts.data?.status==="unavailable")&&<div role="status">Course facts are currently unavailable. Community discussions and groups remain available. <button className="app-button-secondary" onClick={()=>void facts.refetch()}>Retry facts</button></div>}
      {facts.data?.status==="not_found"&&<p>This module was not found for this academic year.</p>}
      {fact&&<><p>{fact.module.description}</p><p><strong>Units</strong> {fact.module.moduleCredit} · {fact.module.department??fact.module.faculty??"Department unavailable"}</p>
        <p><strong>Prerequisites</strong> {fact.module.prerequisite||fact.module.prerequisiteRule||prerequisiteTree(fact.module.prereqTree)||"No prerequisite information supplied."}</p>
        <p><strong>Preclusions</strong> {fact.module.preclusion??"No preclusion information supplied."}</p>
        <p><strong>Corequisites</strong> {fact.module.corequisite??"No corequisite information supplied."}</p>
        <p><strong>Offerings</strong> {fact.module.semesters.map(s=>`Semester ${s.semester}`).join(", ")||"No offering information supplied."}</p>
        <p className="text-sm text-app-muted">{fact.source.stale?"Cached source · ":""}Checked {new Date(fact.source.fetchedAt).toLocaleString()}</p></>}
      {user?.id && <Link to="/assistant" state={{initialQuestion:`What are the prerequisites for ${code} in AY${year}?`}} className="app-button-secondary mr-3">Ask AI about prerequisites</Link>}
      <a href={`https://nusmods.com/courses/${code}`} target="_blank" rel="noreferrer" className="font-semibold text-primary">Open NUSMods</a>
    </section>
    <div className="grid gap-5 lg:grid-cols-2">
      <section className="app-section-card space-y-3"><h2 className="text-xl font-bold">Study groups</h2><p className="text-sm text-app-muted">Groups are associated with the module code across academic years.</p>
        {user?.id&&<Link className="app-button-secondary" to={`/groups?module=${code}&create=1`}>Create study group</Link>}
        {groups.isPending&&<p>Loading groups…</p>}{groups.isError&&<p role="alert">Groups could not be loaded.</p>}
        {groups.data?.length===0&&<p>No study groups for this module yet.</p>}
        {groups.data?.map(group=><Link className="block rounded-lg border p-3 hover:border-primary" key={group.id} to={`/groups/${group.id}`}><strong>{group.name}</strong><p className="text-sm text-app-muted">{group.member_count} members{group.is_member?" · Joined":""}</p><p>{group.description}</p></Link>)}
      </section>
      <section className="app-section-card space-y-3"><h2 className="text-xl font-bold">Student discussions</h2><p className="text-sm text-app-muted">Community posts for {year}. Verify academic decisions with the university.</p>
        {user?.id?<Link className="app-button-primary" to={`/create-post?module=${code}&year=${year}`}>Ask a question</Link>:<Link to="/login">Sign in to post</Link>}
        {posts.isPending&&<p>Loading discussions…</p>}{posts.isError&&<p role="alert">Discussions could not be loaded.</p>}
        {posts.data?.length===0&&<p>No discussions for this module and year yet.</p>}
        {posts.data?.map(post=><Link className="block rounded-lg border p-3 hover:border-primary" key={post.id} to={`/posts/${post.id}`}><strong>{post.title}</strong><p className="line-clamp-2 text-sm">{post.content}</p><p className="text-sm text-app-muted">{post.username} · {post.comment_count} replies</p></Link>)}
      </section>
    </div>
  </div>;
}

export default function ModulesPage(){
  const {year,code}=useParams();
  return <AppShell user={getStoredUser()}>
    {year&&code?(validYear(year)&&validCode.test(code)?<ModuleDetail key={year+code} year={year} code={code}/>:<div className="app-section-card"><p>Invalid module or academic year.</p><Link to="/modules">Explore modules</Link></div>):<Directory/>}
  </AppShell>;
}
