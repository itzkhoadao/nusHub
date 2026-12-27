import http from "k6/http";
import { check, sleep } from "k6";

// Supply synthetic fixture credentials and conversation IDs; never use a real account.
const fixtures=JSON.parse(open(__ENV.FIXTURES_FILE));
const bases=(__ENV.BASE_URLS||__ENV.BASE_URL||"http://127.0.0.1:5521").split(",");
if(bases.some(base=>!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)))throw new Error("Loopback fixture required");
export const options={
  vus:Number(__ENV.VUS||50),duration:__ENV.DURATION||"30s",
  thresholds:{http_req_duration:["p(95)<300"],"http_req_duration{name:feed}":["p(95)<300"],"http_req_duration{name:history}":["p(95)<300"],http_req_failed:["rate<0.01"]},
};
export default function(){
  const base=bases[(__VU-1)%bases.length];
  const user=fixtures[(__VU-1)%fixtures.length];
  const headers={Authorization:"Bearer "+user.token};
  const feed=http.get(base+"/api/posts",{headers,tags:{name:"feed"}});
  const history=http.get(base+"/api/conversations/"+user.conversationId+"/messages",{headers,tags:{name:"history"}});
  check(feed,{"feed 200":r=>r.status===200});
  check(history,{"history 200":r=>r.status===200});
  sleep(.05);
}
