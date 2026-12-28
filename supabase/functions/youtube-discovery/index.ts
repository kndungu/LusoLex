// The server holds the key. Responses contain public metadata only.
const allowed = new Set(["https://kndungu.github.io","http://localhost:5173","http://127.0.0.1:5173"]);
const idPattern = /^[A-Za-z0-9_-]{11}$/;
Deno.serve(async (req: Request) => {
  const origin = req.headers.get("origin") ?? "";
  const headers = {"Access-Control-Allow-Origin":allowed.has(origin)?origin:"", "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods":"POST, OPTIONS", "Vary":"Origin","Cache-Control":"no-store","Content-Type":"application/json"};
  const reply=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers});
  if (origin && !allowed.has(origin)) return reply({error:"Origin unavailable"},403);
  if(req.method==="OPTIONS") return new Response(null,{status:204,headers});
  if(req.method!=="POST") return reply({error:"Method not allowed"},405);
  const auth=req.headers.get("authorization");
  if(!auth?.startsWith("Bearer ")) return reply({error:"Sign in required"},401);
  const url=Deno.env.get("SUPABASE_URL"), anon=Deno.env.get("SUPABASE_ANON_KEY"), key=Deno.env.get("YOUTUBE_DATA_API_KEY");
  if(!url||!anon||!key) return reply({error:"Search unavailable"},503);
  try {
    const authHeaders={authorization:auth,apikey:anon};
    const user=await fetch(url+"/auth/v1/user",{headers:authHeaders,signal:AbortSignal.timeout(6000)});
    if(!user.ok) return reply({error:"Sign in required"},401);
    const raw=await req.text();
    if(raw.length>1500) return reply({error:"Request too large"},400);
    const {query,region,videoId}=JSON.parse(raw);
    if(typeof region!=="string"||!/^[A-Z]{2}$/.test(region)|| (videoId!==undefined ? typeof videoId!=="string"||!idPattern.test(videoId) : typeof query!=="string"||!query.trim()||query.length>200)) return reply({error:"Invalid query"},400);
    const budget=await fetch(url+"/rest/v1/rpc/reserve_listen_discovery",{method:"POST",headers:{...authHeaders,"Content-Type":"application/json"},body:"{}",signal:AbortSignal.timeout(6000)});
    if(!budget.ok||await budget.json()!==true) return new Response('{"error":"Daily search limit reached"}',{status:429,headers:{...headers,"Retry-After":"3600"}});
    async function youtube(resource:string, params:Record<string,string>) {
      const endpoint=new URL("https://www.googleapis.com/youtube/v3/"+resource);
      endpoint.search=new URLSearchParams({...params,key}).toString();
      const response=await fetch(endpoint,{signal:AbortSignal.timeout(8000)});
      if(!response.ok) throw new Error("YouTube unavailable");
      return await response.json();
    }
    const ids:string[]=videoId?[videoId]:(await youtube("search",{part:"snippet",type:"video",videoEmbeddable:"true",videoSyndicated:"true",order:"relevance",regionCode:region,relevanceLanguage:"pt",maxResults:"5",q:query})).items.map((item:{id:{videoId:string}})=>item.id.videoId).filter((id:string)=>idPattern.test(id));
    if(!ids.length) return reply([]);
    const videos=await youtube("videos",{part:"snippet,status,contentDetails",id:ids.join(",")});
    // Preserve returned search order; omit unavailable results and label eligibility independently.
    const candidates=ids.flatMap(id=>{
      const item=videos.items.find((video:{id:string})=>video.id===id);
      if(!item) return [];
      const restriction=item.contentDetails.regionRestriction;
      return [{videoId:id,title:item.snippet.title,channel:item.snippet.channelTitle,channelId:item.snippet.channelId,
        duration:item.contentDetails.duration,
        eligible:item.status.embeddable===true && item.snippet.liveBroadcastContent==="none" && item.contentDetails.contentRating?.ytRating!=="ytAgeRestricted"
         && (!restriction?.allowed||restriction.allowed.includes(region)) && !restriction?.blocked?.includes(region)}];
    });
    return reply(candidates);
  } catch { return reply({error:"YouTube search temporarily unavailable"},503); }
});
