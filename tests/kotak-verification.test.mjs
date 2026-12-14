import test from 'node:test';
import assert from 'node:assert/strict';
import {KotakVerification} from '../server/kotak-verification.mjs';
const json=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json'}});
const input={mobileNumber:'+919876543210',ucc:'TEST123',totp:'123456'};
function fixture(){let now=100000,key='fixture-key';const requests=[];const service=new KotakVerification({read:async()=>({token:key})},{now:()=>now,fetchImpl:async(url,options)=>{requests.push({url,options});if(url.endsWith('tradeApiLogin'))return json({data:{token:'private-view-token',sid:'view-sid'}});if(url.endsWith('tradeApiValidate'))return json({data:{token:'private-trade-token',sid:'trade-sid',baseUrl:'https://mis.kotaksecurities.com'}});if(url.endsWith('get-client-ip'))return json({data:[{ip:'203.0.113.1'}],status:'success',stCode:1000});return json([{ltp:'123.5',oi:'42',lstup_time:'2026-12-02T09:15:00+05:30'}]);}});return {service,requests,advance:delta=>now+=delta,key:value=>key=value};}
async function login(service,owner='admin'){await service.run(owner,'login',input);return service.run(owner,'validate',{mpin:'123456'});}
test('Kotak verification follows two-factor flow, keeps secrets server-side and verifies real-shaped read-only responses',async()=>{
 const {service,requests}=fixture();assert.equal((await service.run('admin','status')).authenticated,false);
 await assert.rejects(service.run('admin','probe',{kind:'ip'}),/Complete TOTP/);
 const pending=await service.run('admin','login',input);assert.equal(pending.state,'mpin-required');const ready=await service.run('admin','validate',{mpin:'123456'});assert.equal(ready.authenticated,true);assert.equal(ready.scannerConnected,false);
 assert.equal(requests[1].options.headers.Auth,'private-view-token');assert.equal(requests[1].options.headers.sid,'view-sid');
 const ip=await service.run('admin','probe',{kind:'ip'});assert.equal(ip.result.summary.outboundIp,'203.0.113.1');assert.equal(requests.at(-1).options.headers.Auth,'private-trade-token');
 const quote=await service.run('admin','probe',{kind:'quote',segment:'nse_fo',instrument:'123'});assert.equal(quote.result.summary.price,123.5);assert.equal(quote.result.summary.oiVerified,true);
 const exposed=JSON.stringify(quote);assert.doesNotMatch(exposed,/private-|fixture-key|TEST123|9876543210/);assert.equal(requests.every(r=>!r.url.includes('/order/')),true);
 assert.equal((await service.run('other','status')).authenticated,false);await service.run('admin','disconnect');assert.equal((await service.run('admin','status')).authenticated,false);
});
test('Kotak sessions expire and are invalidated by consumer-key replacement',async()=>{
 const f=fixture();await f.service.run('admin','login',input);f.advance(5*60000);await assert.rejects(f.service.run('admin','validate',{mpin:'123456'}),/Start TOTP/);await login(f.service);f.key('replacement');assert.equal((await f.service.run('admin','status')).authenticated,false);await login(f.service);f.advance(30*60000);assert.equal((await f.service.run('admin','status')).authenticated,false);
});
test('Kotak does not count error, missing data or malformed broker replies as success',async()=>{
 const f=fixture();f.service.fetch=async()=>json({data:{}});await assert.rejects(f.service.run('admin','login',input),/did not accept/);assert.equal(f.service.sessions.size,0);
 const g=fixture();await login(g.service);for(const response of [json({error:'private-secret-value'}),json({data:[]}),new Response('not json')]){g.service.fetch=async()=>response;const result=await g.service.run('admin','probe',{kind:'quote',segment:'nse_cm',instrument:'123'});assert.equal(result.result.state,'failed');assert.doesNotMatch(JSON.stringify(result),/private-secret-value/);}
 g.service.fetch=async()=>json({error:'denied'},401);const result=await g.service.run('admin','probe',{kind:'ip'});assert.equal(result.authenticated,false);
});
test('Kotak rejects arbitrary endpoints, invalid inputs and oversized windows before network requests',async()=>{
 const f=fixture();await assert.rejects(f.service.run('admin','login',{...input,totp:'bad'}),/valid current/);assert.equal(f.requests.length,0);
 await login(f.service);const count=f.requests.length;await assert.rejects(f.service.run('admin','probe',{kind:'quote',segment:'nse_cm',instrument:'../../order/place'}),/instrument/);await assert.rejects(f.service.run('admin','probe',{kind:'history',segment:'nse_cm',instrument:'123',from:'2026-01-01',to:'2026-12-01'}),/seven days/);assert.equal(f.requests.length,count);
 const g=fixture();await g.service.run('admin','login',input);g.service.fetch=async()=>json({data:{token:'trade',sid:'sid',baseUrl:'https://evil.example'}});await assert.rejects(g.service.run('admin','validate',{mpin:'123456'}),/unsupported/);assert.equal((await g.service.run('admin','status')).authenticated,false);
});
test('Kotak rejects concurrent authentication attempts and releases the request owner on failure',async()=>{
 const f=fixture();let release;f.service.fetch=()=>new Promise(resolve=>release=resolve);const first=f.service.run('admin','login',input);await new Promise(resolve=>setImmediate(resolve));await assert.rejects(f.service.run('admin','login',input),/already running/);release(json({error:'denied'}));await assert.rejects(first);assert.equal(f.service.busy.size,0);
});

test('market-data checks work with a consumer key alone and accept documented and observed chain shapes',async()=>{
 const f=fixture();const quote=await f.service.run('admin','probe',{kind:'quote',segment:'nse_cm',instrument:'1333'});assert.equal(quote.result.state,'passed');assert.equal(quote.authenticated,false);assert.equal(quote.state,'authentication-required');assert.equal(f.requests[0].options.headers.Auth,undefined);assert.equal(quote.result.summary.oiVerified,false);
 f.service.fetch=async()=>json({future_contracts:[{inst:{neoSymbol:'nse_fo|53001',exp:'2026-12-29'},quote:{ltp:'24000'},oi:{cur:'12345',prev:'12000'}}],call:[],put:[]});const futures=await f.service.run('admin','probe',{kind:'futures',underlying:'NIFTY'});assert.equal(futures.result.summary.contracts[0].oi,12345);assert.equal(futures.result.summary.oiVerified,true);
 f.service.fetch=async()=>json({data:{call:[{instrument:{neoSymbol:'nse_fo|123'},quote:{ltp:'10'},openInterest:{current:200}}],put:[]}});const chain=await f.service.run('admin','probe',{kind:'chain',underlying:'NIFTY'});assert.equal(chain.result.summary.rows,1);assert.equal(chain.result.summary.oiVerified,true);
 f.service.fetch=async()=>json({data:{candles:[['2026-12-01T09:15:00+0530',100,101,99,100,500,null]]}});const history=await f.service.run('admin','probe',{kind:'history',segment:'nse_cm',instrument:'1333',from:'2026-12-01',to:'2026-12-01'});assert.equal(history.result.state,'passed');assert.equal(history.result.summary.oiVerified,false);
 await assert.rejects(f.service.run('admin','probe',{kind:'ip'}),/Complete TOTP/);
});
test('malformed historical candles and empty numeric fields remain unavailable',async()=>{
 const f=fixture();f.service.fetch=async()=>json([{ltp:'',oi:''}]);const quote=await f.service.run('admin','probe',{kind:'quote',segment:'nse_fo',instrument:'123'});assert.equal(quote.result.state,'failed');f.service.fetch=async()=>json({data:{candles:[['bad time',100,101,99,100]]}});const history=await f.service.run('admin','probe',{kind:'history',segment:'nse_cm',instrument:'1333',from:'2026-12-01',to:'2026-12-01'});assert.equal(history.result.state,'failed');
});

test('verification HTTP endpoints enforce admin, CSRF and origin checks and reject malformed request bodies',async()=>{
 const {mkdtemp,rm}=await import('node:fs/promises'),{tmpdir}=await import('node:os'),{join,basename}=await import('node:path'),{createServer}=await import('node:http'),{createAuthentication}=await import('../server/auth.mjs'),{createUtilityApi}=await import('../server/utility-api.mjs');
 const root=await mkdtemp(join(tmpdir(),'orderbook-kotak-http-'));let auth,utility;
 const server=createServer(async(req,res)=>{const url=new URL(req.url,'http://localhost');if(await auth.handle(req,res,url))return;try{auth.authorize(req);if(await utility(req,res,url))return;res.writeHead(404);res.end();}catch(error){res.writeHead(error.status||500);res.end(JSON.stringify({error:error.message}));}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;auth=createAuthentication(root,{origin,env:{}});await auth.ready;const password='Test authentication passphrase 2026';await auth.accounts.createPasswordUser({username:'admin',role:'admin',password});await auth.accounts.createPasswordUser({username:'trader',password});utility=createUtilityApi({ready:Promise.resolve(),providerId:'yahoo'},root,{authorizeWrite:req=>auth.authorize(req,{admin:true,write:true})});
 const endpoint=origin+'/api/providers/kotak-neo/verify/status',request=(headers,body='{}')=>fetch(endpoint,{method:'POST',headers,body});
 const identity=async username=>{const response=await fetch(origin+'/auth/login',{method:'POST',headers:{Origin:origin,'x-orderbook-request':'1','Content-Type':'application/json'},body:JSON.stringify({username,password})}),data=await response.json();return {Origin:origin,'x-orderbook-request':'1','Content-Type':'application/json',Cookie:response.headers.getSetCookie().map(s=>s.split(';')[0]).join('; '),'x-orderbook-csrf':data.csrf};};
 try{assert.equal((await request({})).status,401);const admin=await identity('admin'),user=await identity('trader');assert.equal((await request(user)).status,403);assert.equal((await request({...admin,'x-orderbook-csrf':'bad'})).status,403);assert.equal((await request({...admin,Origin:'https://other.invalid'})).status,403);assert.equal((await request(admin,'null')).status,400);assert.equal((await request(admin,'[]')).status,400);assert.equal((await fetch(endpoint,{headers:admin})).status,405);const accepted=await request(admin);assert.equal(accepted.status,200);assert.equal((await accepted.json()).authenticated,false);}finally{await new Promise(resolve=>server.close(resolve));auth.close();assert.match(basename(root),/^orderbook-kotak-http-/);await rm(root,{recursive:true,force:true});}
});

test('changing or removing a key invalidates all admin sessions including a pending login',async()=>{
 const f=fixture();await login(f.service,'first');await login(f.service,'second');f.service.invalidate();assert.equal((await f.service.run('first','status')).authenticated,false);assert.equal((await f.service.run('second','status')).authenticated,false);
 let release;f.service.fetch=()=>new Promise(resolve=>release=resolve);const pending=f.service.run('first','login',input);await new Promise(resolve=>setImmediate(resolve));f.service.invalidate();release(json({data:{token:'old-token',sid:'old-sid'}}));await assert.rejects(pending,/configured key changed/);assert.equal((await f.service.run('first','status')).authenticated,false);
});

test('authenticated broker base URLs preserve their returned service path',async()=>{
 const f=fixture();await f.service.run('admin','login',input);f.service.fetch=async()=>json({data:{token:'trade',sid:'sid',baseUrl:'https://mis.kotaksecurities.com/service/'}});await f.service.run('admin','validate',{mpin:'123456'});let target;f.service.fetch=async url=>{target=url;return json([{ltp:'10'}]);};await f.service.run('admin','probe',{kind:'quote',segment:'nse_cm',instrument:'1333'});assert.match(target,/kotaksecurities\.com\/service\/script-details\//);
});

test('readiness consumes the verification owner’s sample facts and revoked sessions retain their failure result',async()=>{
 const {checkKotakConnection}=await import('../server/kotak-diagnostics.mjs');const f=fixture(),sample=await f.service.run('admin','probe',{kind:'quote',segment:'nse_cm',instrument:'1333'}),ready=await checkKotakConnection({status:async()=>({saved:true})},{verification:sample});assert.equal(ready.tokenValidated,true);assert.equal(ready.connected,false);assert.equal(ready.state,'scanner-pending');assert.equal(ready.checks.find(check=>check.name==='Market-data sample access').state,'passed');
 f.service.fetch=async()=>json({error:'expired'},401);const revoked=await f.service.run('admin','probe',{kind:'quote',segment:'nse_cm',instrument:'1333'});assert.equal(revoked.authenticated,false);assert.equal(revoked.checks[0].state,'failed');
});
