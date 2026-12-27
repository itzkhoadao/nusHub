import http from "k6/http";
import { check, sleep } from "k6";

// Supply synthetic fixture credentials and conversation IDs; never use a real account.
const fixtures=JSON.parse(open(__ENV.FIXTURES_FILE));
const base=__ENV.BASE_URL||"http://127.0.0.1:5521";
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(base))throw new Error("Loopback fixture required");
export const options={
  vus:Number(__ENV.VUS||50),duration:__ENV.DURATION||"30s",
  thresholds:{http_req_duration:["p(95)<300"],http_req_failed:["rate<0.01"]},
};
export default function(){
  const user=fixtures[(__VU-1)%fixtures.length];
  const headers={Authorization:"Bearer "+user.token};
  const feed=http.get(base+"/api/posts",{headers,tags:{name:"feed"}});
  const history=http.get(base+"/api/conversations/"+user.conversationId+"/messages",{headers,tags:{name:"history"}});
  check(feed,{"feed 200":r=>r.status===200});
  check(history,{"history 200":r=>r.status===200});
  sleep(.05);
}
