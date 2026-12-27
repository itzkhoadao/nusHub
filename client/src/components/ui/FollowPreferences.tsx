import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { communityTopics, followsKey, getFollows, modulePath, setFollow } from "../../utils/moduleApi";
import { getStoredUser } from "../../utils/authStorage";

export default function FollowPreferences(){
  const user=getStoredUser();
  const queryClient=useQueryClient();
  const key=followsKey(String(user?.id??"guest"));
  const follows=useQuery({queryKey:key,queryFn:getFollows,enabled:Boolean(user?.id)});
  const mutation=useMutation({mutationFn:({path,followed}:{path:string;followed:boolean})=>setFollow(path,followed),
    onSuccess:()=>queryClient.invalidateQueries({queryKey:key})});
  return <section className="app-section-card space-y-5">
    <div><h2 className="text-xl font-bold text-app-text">Your followed topics and modules</h2><p className="text-sm text-app-muted">Manage the discussions shown in your Following feed.</p></div>
    {follows.isError && <p role="alert">Could not load your follows.</p>}
    {mutation.isError && <p role="alert">{mutation.error.message}</p>}
    <div className="flex flex-wrap gap-2">
      {communityTopics.map(topic=>{
        const followed=follows.data?.topics.includes(topic)??false;
        return <button key={topic} type="button" aria-pressed={followed} disabled={follows.isPending||follows.isError||mutation.isPending}
          className={followed?"app-button-primary":"app-button-secondary"}
          onClick={()=>mutation.mutate({path:"topics/"+encodeURIComponent(topic),followed:!followed})}>{topic}</button>;
      })}
    </div>
    <div className="space-y-2">
      {(follows.data?.modules??[]).map(item=><div key={item.module_year+item.module_code} className="flex items-center justify-between gap-3 rounded-lg border p-3">
        <Link className="font-semibold text-primary" to={modulePath(item.module_year,item.module_code)}>{item.module_code} · {item.module_year}</Link>
        <button type="button" disabled={mutation.isPending} className="app-button-secondary"
          onClick={()=>mutation.mutate({path:`modules/${item.module_year}/${item.module_code}`,followed:false})}>Unfollow</button>
      </div>)}
      {!follows.isPending&&!follows.data?.modules.length&&<p className="text-sm text-app-muted">No followed modules yet.</p>}
      <Link to="/modules" className="font-semibold text-primary">Explore modules</Link>
    </div>
  </section>;
}
