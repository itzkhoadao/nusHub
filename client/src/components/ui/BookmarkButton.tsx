import { useMutation,useQuery,useQueryClient } from "@tanstack/react-query";
import { getStoredUser } from "../../utils/authStorage";
import { discoveryRead,discoveryWrite } from "../../utils/discoveryApi";
export default function BookmarkButton({postId,className="app-button-secondary"}:{postId:string;className?:string}){
  const user=getStoredUser();
  const client=useQueryClient();
  const key=["bookmark",user?.id,postId];
  const query=useQuery({queryKey:key,queryFn:({signal})=>discoveryRead<{saved:boolean}>(`bookmarks/${postId}`,signal),enabled:Boolean(user?.id),retry:false});
  const mutation=useMutation({mutationFn:(saved:boolean)=>discoveryWrite<{saved:boolean}>(`bookmarks/${postId}`,saved?"PUT":"DELETE"),onSuccess:data=>{client.setQueryData(key,data);void client.invalidateQueries({queryKey:["saved",user?.id]});}});
  if(!user?.id)return null;
  const saved=query.data?.saved??false;
  return <><button type="button" className={className} aria-pressed={saved} disabled={query.isPending||query.isError||mutation.isPending} onClick={()=>mutation.mutate(!saved)}>{saved?"Remove bookmark":"Bookmark"}</button>{query.isError&&<button type="button" onClick={()=>void query.refetch()}>Retry bookmark</button>}{mutation.isError&&<span role="alert">Bookmark update failed. Try again.</span>}</>;
}
