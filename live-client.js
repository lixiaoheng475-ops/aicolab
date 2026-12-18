"use strict";
// Supabase Auth and PostgREST using the publishable key only.
// No session persistence, no automatic retry of any mutation.
function liveClient(config) {
  let token = null, expires = 0, timer = null;
  const listeners = new Set();
  function clear(event = "SIGNED_OUT") {
    token = null; expires = 0; clearTimeout(timer);
    for (const cb of listeners) cb(event, null);
  }
  async function request(path, method = "GET", body, bearer = token) {
    const headers = {"apikey":config.key, "Accept":"application/json"};
    if (bearer) headers.Authorization = "Bearer " + bearer;
    if (body !== undefined) headers["Content-Type"] = "application/json";
    try {
      const response = await fetch(config.url + path, {
        method, headers, body:body === undefined ? undefined : JSON.stringify(body),
        credentials:"omit", cache:"no-store", redirect:"error", signal:AbortSignal.timeout(20000)
      });
      const raw = await response.text();
      let data = null;
      if (raw) {
        try { data = JSON.parse(raw); } catch { return {data:null,error:"invalid response",status:response.status}; }
      }
      return {data:response.ok ? data : null,error:response.ok ? null : "request rejected",status:response.status};
    } catch { return {data:null,error:"network error",status:0}; }
  }
  function active() {
    if (token && Date.now() >= expires) clear();
    return !!token;
  }
  async function signIn(email,password) {
    clear();
    const result = await request("/auth/v1/token?grant_type=password","POST",{email,password},null);
    const session = result.data;
    if (result.error || typeof session?.access_token !== "string" ||
        !Number.isFinite(session.expires_in) || session.expires_in <= 0) return {error:"登入失敗或暫時無法連線。"};
    token = session.access_token;
    expires = Date.now() + session.expires_in * 1000;
    timer = setTimeout(() => clear(),Math.min(session.expires_in*1000,2147483647));
    for (const cb of listeners) cb("SIGNED_IN",null);
    return {error:null};
  }
  return {
    auth:{
      signInWithPassword:({email,password})=>signIn(email,password),
      async getUser(){
        if (!active()) return {data:null,error:"not signed in"};
        const result = await request("/auth/v1/user");
        if (result.status === 401) clear();
        return {data:result.error ? null : {user:result.data},error:result.error};
      },
      onAuthStateChange(cb){listeners.add(cb);return {data:{subscription:{unsubscribe:()=>listeners.delete(cb)}}};},
      async signOut(){
        const old=token;clear();
        if(!old)return {error:null};
        return request("/auth/v1/logout?scope=local","POST",undefined,old);
      }
    },
    async cloudDispatch(item){
      if (!active()) return {data:null,error:"not signed in",status:401};
      return request("/functions/v1/claude-research","POST",item);
    },
    // 0036: GitHub write steps (draft / merge / reject a proposal) through the r32-mcp Edge Function's owner route.
    // Only Hank's own sign-in is sent; the GitHub token stays on the server.
    async ownerWrite(op,id){
      if (!active()) return {data:null,error:"not signed in",status:401};
      if (!["draft","merge","reject"].includes(op) || !/^[0-9a-f-]{36}$/.test(String(id))) return {data:null,error:"invalid request",status:400};
      const result=await request("/functions/v1/r32-mcp/owner","POST",{op,id});
      if (result.status===401) clear();
      return result;
    },
    async rpc(name,args){
      if (!active()) return {data:null,error:"not signed in",status:401};
      if (!/^[a-z][a-z0-9_]*$/.test(name)) return {data:null,error:"invalid RPC",status:400};
      const result=await request("/rest/v1/rpc/"+name,"POST",args??{});
      if (result.status===401) clear();
      return result;
    }
  };
}
