import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto';

// Only DNS and the Oncall network edge are substituted. The isolated sender
// must use the saved parent route's signature and the separate child bearer.
export function isolatedOncallEdge(){
 const origin='https://oncall.example.com',source='intake:synthetic-uptime',service='synthetic-checkout';
 const url=`${origin}/api/ingress/${source}`,parent=randomBytes(32).toString('hex');
 const routeId=randomUUID(),alertId=randomUUID(),childSource=`intake:drill:${routeId}`;
 const calls=[],unexpected=[];
 const replies=new Map([
  ['trigger',[()=>new Response(null,{status:503}),receipt=>Response.json({...receipt,service:'other-service'})]],
  ['recover',[receipt=>Response.json({...receipt,state:'active'}),receipt=>Response.json({...receipt,suppressed:false})]],
 ]);
 return {
  bindings:{ONCALL_HANDOFF_URL:url},routeId,alertId,calls,unexpected,
  destination:{name:'Synthetic parent route',kind:'webhook',url,enabled:true,webhookSigning:true,
   webhookTemplate:{version:1,method:'POST',mode:'oncall',template:{source,service,environment:'synthetic',severity:'critical'},headerNames:['authorization']},
   webhookHeaders:{authorization:`Bearer ${parent}`}},
  async outbound(request){
   const target=new URL(request.url);
   if(target.origin==='https://cloudflare-dns.com'&&target.searchParams.get('name')===new URL(origin).hostname){
    const ipv4=target.searchParams.get('type')==='A';
    return Response.json({Status:0,Answer:[{type:ipv4?1:28,data:ipv4?'93.184.215.14':'2606:2800:21f:cb07:6820:80da:af6b:8b2c'}]});
   }
   if(request.url!==`${origin}/api/ingress/${childSource}`||request.method!=='POST'){
    unexpected.push(target.origin+target.pathname);
    return new Response(null,{status:404});
   }
   const raw=await request.text(),event=JSON.parse(raw),timestamp=request.headers.get('x-oncall-timestamp');
   const bearer=request.headers.get('authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
   const signature=createHmac('sha256',parent).update(`${timestamp}.${raw}`).digest('hex');
   calls.push({raw,event,bearerDigest:bearer&&createHash('sha256').update(bearer).digest('hex'),
    signed:Boolean(timestamp)&&request.headers.get('x-oncall-signature')===signature});
   const receipt={id:alertId,service,state:event.intent==='trigger'?'active':'recovered',suppressed:true};
   const respond=replies.get(event.intent)?.shift();
   return respond?respond(receipt):Response.json(receipt);
  },
  verify(credentialDigest){
   assert.deepEqual(unexpected,[],'only the bound child intake is contacted');
   for(const {event,bearerDigest,signed} of calls){
    assert.ok(bearerDigest===credentialDigest,'the child bearer matches the prepared credential digest');
    assert.ok(signed,'the child request is signed by the selected parent key');
    assert.deepEqual([event.source,event.service,event.key,event.generation],[childSource,service,routeId,routeId]);
   }
  },
 };
}
