// A manager has a seed bearer and the resource URI returned by app.access.
// Send only those credentials; native owner pages are separate doors.
export async function seedTool(request,access,name,args,meta,version='2025-11-25'){
 const params={name,arguments:args};
 if(version==='2026-07-28')params._meta={'io.modelcontextprotocol/protocolVersion':version,
  'io.modelcontextprotocol/clientCapabilities':{},'io.modelcontextprotocol/clientInfo':{name:'uptime-manager',version:'1'},...meta};
 else if(meta)params._meta=meta;
 const response=await request(access.resource,{method:'POST',headers:{authorization:'Bearer '+access.access_token,
  accept:'application/json, text/event-stream','content-type':'application/json','MCP-Protocol-Version':version,
  'Mcp-Method':'tools/call','Mcp-Name':name},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params})});
 const message=await response.json();
 return {result:message.result,message,status:response.status};
}
