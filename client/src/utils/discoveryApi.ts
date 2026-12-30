import { apiUrl, mutationFetch } from "./api";
import { getAuthToken } from "./authStorage";
import { communityRead } from "./moduleApi";

export type DiscoveryPost={id:string;title:string;path:string;topic:string|null;module_code:string|null;reason?:"module"|"topic"};
export type DiscoveryGroup={id:string;name:string;module_code:string|null};
export type Preferences={upvotes:boolean;comments:boolean;replies:boolean};
export const discoveryRead=<T>(path:string,signal?:AbortSignal)=>communityRead<T>("/api/discovery/"+path,signal);
export async function discoveryWrite<T>(path:string,method:"PUT"|"DELETE",body?:unknown):Promise<T>{
  const token=getAuthToken();
  if(!token)throw new Error("Sign in required");
  const response=await mutationFetch(apiUrl("/api/discovery/"+path),{method,headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:body===undefined?undefined:JSON.stringify(body)});
  if(!response.ok)throw new Error("Could not save changes");
  return response.json();
}
