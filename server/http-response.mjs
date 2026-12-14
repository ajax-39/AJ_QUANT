import {gzip} from 'node:zlib';
import {promisify} from 'node:util';
const zip=promisify(gzip);
export function acceptsGzip(header=''){
 return String(header).split(',').some(part=>{const [name,...parameters]=part.trim().toLowerCase().split(';');const q=parameters.find(p=>p.trim().startsWith('q='));return name==='gzip'&&(!q||Number(q.trim().slice(2))>0);});
}
export function sendJson(req,res,value,vary='Accept-Encoding'){return sendBytes(req,res,Buffer.from(JSON.stringify(value)),'application/json; charset=utf-8',vary);}
export async function sendBytes(req,res,bytes,type='application/octet-stream',vary='Accept-Encoding'){
 const compressed=acceptsGzip(req.headers['accept-encoding'])&&bytes.length>1024;
 const body=compressed?await zip(bytes,{level:4}):bytes;
 if(res.destroyed)return;
 res.writeHead(200,{'Content-Type':type,'Content-Length':body.length,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Vary':vary,...(compressed?{'Content-Encoding':'gzip'}:{})});
 res.end(req.method==='HEAD'?undefined:body);
}
