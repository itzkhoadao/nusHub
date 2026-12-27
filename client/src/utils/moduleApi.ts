import { apiUrl, mutationFetch } from "./api";
import { getAuthToken } from "./authStorage";

export type ModuleFollow = {module_year:string;module_code:string};
export type Follows = {modules:ModuleFollow[];topics:string[]};
export const communityTopics = ["Modules","Housing","Food","Buses","Facilities","General"];
export function currentAcademicYear(){
  const date=new Date();
  const year=date.getMonth()>=7?date.getFullYear():date.getFullYear()-1;
  return `${year}-${year+1}`;
}
export async function communityRead<T>(path:string, signal?:AbortSignal):Promise<T>{
  const token=getAuthToken();
  const response=await fetch(apiUrl(path),{headers:token?{Authorization:`Bearer ${token}`}:{},signal});
  if(!response.ok)throw new Error("Could not load this information.");
  return response.json();
}
export const followsKey=(userId:string)=>["follows",userId] as const;
export function getFollows(){return communityRead<Follows>("/api/follows");}
export async function setFollow(path:string, followed:boolean){
  const token=getAuthToken();
  if(!token)throw new Error("Sign in to follow.");
  const response=await mutationFetch(apiUrl("/api/follows/"+path),{method:followed?"PUT":"DELETE",headers:{Authorization:`Bearer ${token}`}});
  if(!response.ok)throw new Error("Could not update your follows.");
}
export function modulePath(year:string,code:string){return `/modules/${encodeURIComponent(year)}/${encodeURIComponent(code)}`;}
