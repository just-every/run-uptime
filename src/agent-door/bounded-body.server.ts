// A signed Business policy is a few KiB. Its receiver parses JSON before it can verify the signature,
// so the bytes are bounded while they are read, before Base's door sees the request.
export const POLICY_BODY_LIMIT=256*1024
export async function boundedRequest(request:Request,limit:number):Promise<Request|null>{
 if(Number(request.headers.get('content-length')??0)>limit)return null
 const reader=request.body?.getReader();if(!reader)return request
 const chunks:Uint8Array[]=[];let size=0
 try{
  for(;;){const {value,done}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();return null}chunks.push(value)}
 }finally{reader.releaseLock()}
 const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength}
 return new Request(request,{body:bytes})
}
