import path from 'node:path';
import {readFileSync} from 'node:fs';
import {timingSafeEqual} from 'node:crypto';
import {createRemoteJWKSet,jwtVerify} from 'jose';
import {Accounts,accountError,publicProfile,checkPassword} from './accounts.mjs';
import {sendJson} from './http-response.mjs';
const cookieValue=(req,name)=>{const text=(req.headers.cookie||'').split(';').map(s=>s.trim()).find(s=>s.startsWith(name+'='));return text?text.slice(name.length+1):'';};
const equal=(left,right)=>{const a=Buffer.from(String(left||'')),b=Buffer.from(String(right||''));return a.length===b.length&&timingSafeEqual(a,b);};
async function readJson(req,maxBytes=3.2*1024*1024){
 if(!req.headers['content-type']?.startsWith('application/json'))throw accountError('Send JSON data.',415);
 let size=0,parts=[];for await(const part of req){size+=part.length;if(size>maxBytes)throw accountError('Request is too large.',413);parts.push(part);}
 try{const value=JSON.parse(Buffer.concat(parts));if(!value||typeof value!=='object'||Array.isArray(value))throw Error();return value;}catch{throw accountError('Invalid JSON data.');}
}
export function googleConfiguration(env){
 let file={};if(env.ORDERBOOK_GOOGLE_CONFIG){const raw=JSON.parse(readFileSync(env.ORDERBOOK_GOOGLE_CONFIG,'utf8'));file=raw.web||raw;}
 const clientId=env.GOOGLE_CLIENT_ID||file.client_id||'',clientSecret=env.GOOGLE_CLIENT_SECRET||file.client_secret||'';
 return {clientId,clientSecret,enabled:!!clientId&&!!clientSecret};
}
export async function verifyGoogleIdentity(token,{keys,clientId}){return (await jwtVerify(token,keys,{issuer:['https://accounts.google.com','accounts.google.com'],audience:clientId,algorithms:['RS256'],maxTokenAge:'10m'})).payload;}
export function createAuthentication(cacheDir,{origin,env=process.env,now=Date.now,fetchImpl=fetch,verifyGoogleToken}={}){
 const publicOrigin=new URL(origin).origin,secure=new URL(publicOrigin).protocol==='https:',accounts=new Accounts(path.join(cacheDir,'auth'),{now}),google=googleConfiguration(env);
 const acceptedOrigins=new Set([publicOrigin]);if(!secure&&['localhost','127.0.0.1'].includes(new URL(publicOrigin).hostname)){acceptedOrigins.add('http://localhost:'+new URL(publicOrigin).port);acceptedOrigins.add('http://127.0.0.1:'+new URL(publicOrigin).port);}
 const sessionName=secure?'__Host-orderbook_session':'orderbook_session',oauthName=secure?'__Host-orderbook_oauth':'orderbook_oauth',callback=publicOrigin+'/auth/google/callback';
 const ready=accounts.bootstrap(env.ORDERBOOK_BOOTSTRAP_ADMIN);
 const keys=createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs'));
 const verify=verifyGoogleToken||(token=>verifyGoogleIdentity(token,{keys,clientId:google.clientId}));
 const cookie=(name,value,maxAge)=>name+'='+value+'; Path=/; HttpOnly; SameSite=Lax'+(secure?'; Secure':'')+'; Max-Age='+maxAge;
 const session=req=>accounts.session(cookieValue(req,sessionName));
 const allowTunnel=env.ORDERBOOK_TUNNEL_SHARE==='1';
 function isAllowedOrigin(req){
  const origin=req.headers.origin;if(!origin)return false;
  if(acceptedOrigins.has(origin))return true;
  if(!allowTunnel)return false;
  try{const u=new URL(origin),host=(req.headers['x-forwarded-host']||req.headers.host||'').split(',')[0].trim();return u.protocol==='https:'&&u.host===host&&['.ngrok-free.app','.ngrok-free.dev','.ngrok.io','.ngrok.app'].some(s=>u.hostname.endsWith(s));}catch{return false;}
 }
 function assertOrigin(req){
  if(!isAllowedOrigin(req)||req.headers['x-orderbook-request']!=='1'||req.headers['sec-fetch-site']==='cross-site')throw accountError('Use this application to make account changes.',403);
 }
 function authorize(req,{admin=false,write=false}={}){
  const current=session(req);if(!current)throw accountError('Please sign in to continue.',401);
  if(req.headers['x-orderbook-account']&&req.headers['x-orderbook-account']!==current.user.id)throw accountError('The active account changed. Reload to continue.',401);
  if(admin&&current.user.role!=='admin')throw accountError('Administrator access required.',403);
  if(write){assertOrigin(req);if(!equal(req.headers['x-orderbook-csrf'],current.csrf))throw accountError('Your session changed. Reload the page and try again.',403);}
  return current;
 }
 function writeSession(res,result){res.setHeader('Set-Cookie',cookie(sessionName,result.token,Math.floor((result.expiresAt-now())/1000)));}
 function redirect(res,location){res.writeHead(302,{Location:location,'Cache-Control':'no-store','Referrer-Policy':'no-referrer'});res.end();}
 async function handle(req,res,url){
  const p=url.pathname;if(!p.startsWith('/auth/')&&!p.startsWith('/api/account/')&&!p.startsWith('/api/admin/')&&p!=='/api/feedback')return false;
  try{
   await ready;
   if(p==='/auth/status'&&req.method==='GET'){await sendJson(req,res,{googleAvailable:google.enabled,passwordAvailable:!!accounts.one("SELECT 1 FROM users WHERE provider='password' LIMIT 1"),registration:'google-only'});return true;}
   if(p==='/auth/login'&&req.method==='POST'){
    assertOrigin(req);const body=await readJson(req,8192),ip=req.headers['x-real-ip']||req.socket.remoteAddress||'unknown';accounts.rateLimit('login:'+ip);const result=await accounts.login(body.username,body.password,{remember:body.remember===true});writeSession(res,result);await sendJson(req,res,{user:publicProfile(result.user),csrf:result.csrf});return true;
   }
   if(p==='/auth/google/start'&&req.method==='GET'){
    if(!google.enabled)throw accountError('Google sign-in is awaiting administrator configuration.',503);
    accounts.rateLimit('oauth:'+(req.headers['x-real-ip']||req.socket.remoteAddress),{limit:30});
    const flow=accounts.createOAuthState();res.setHeader('Set-Cookie',cookie(oauthName,flow.binding,600));const params=new URLSearchParams({client_id:google.clientId,redirect_uri:callback,response_type:'code',scope:'openid email profile',state:flow.state,nonce:flow.nonce,code_challenge:flow.challenge,code_challenge_method:'S256',prompt:'select_account'});
    redirect(res,'https://accounts.google.com/o/oauth2/v2/auth?'+params);return true;
   }
   if(p==='/auth/google/callback'&&req.method==='GET'){
    const state=accounts.consumeOAuthState(url.searchParams.get('state'),cookieValue(req,oauthName));res.setHeader('Set-Cookie',cookie(oauthName,'',0));
    if(url.searchParams.has('error'))throw accountError('Google sign-in was cancelled. Try again.');
    if(!google.enabled||!url.searchParams.get('code'))throw accountError('Google did not return an authorization code.');
    const response=await fetchImpl('https://oauth2.googleapis.com/token',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({code:url.searchParams.get('code'),client_id:google.clientId,client_secret:google.clientSecret,redirect_uri:callback,grant_type:'authorization_code',code_verifier:state.verifier}),signal:AbortSignal.timeout(15000)});
    const tokens=await response.json();if(!response.ok||typeof tokens.id_token!=='string')throw accountError('Google sign-in could not be completed. Try again.',502);
    const identity=await verify(tokens.id_token);if(!equal(identity.nonce,state.nonce))throw accountError('Google identity verification failed.',403);
    let profile={...identity};if(tokens.access_token){const info=await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo',{headers:{Authorization:'Bearer '+tokens.access_token},signal:AbortSignal.timeout(10000)});if(!info.ok)throw accountError('Google profile could not be loaded.',502);const details=await info.json();if(details.sub!==identity.sub)throw accountError('Google profile did not match the verified identity.',403);profile={...details,...identity};}
    const user=accounts.googleUser(profile),result=accounts.createSession(user);writeSession(res,result);res.appendHeader('Set-Cookie',cookie(oauthName,'',0));redirect(res,'/');return true;
   }
   if(p==='/auth/logout'&&req.method==='POST'){const current=authorize(req,{write:true});accounts.revoke(cookieValue(req,sessionName));res.setHeader('Set-Cookie',cookie(sessionName,'',0));await sendJson(req,res,{ok:true});return true;}
   const current=authorize(req,{admin:p.startsWith('/api/admin/'),write:!['GET','HEAD'].includes(req.method)}),user=current.user;
   if(p==='/api/account/me'&&req.method==='GET'){await sendJson(req,res,{user:publicProfile(user),csrf:current.csrf,workspace:accounts.workspace(user.id),googleAvailable:google.enabled,providerAccess:accounts.providerAccess(user)});return true;}
   if(p==='/api/account/workspace'&&req.method==='PUT'){const body=await readJson(req);await sendJson(req,res,accounts.saveWorkspace(user.id,body.revision,body.changes));return true;}
   if(p==='/api/account/alerts'&&req.method==='GET'){const after=Number(url.searchParams.get('after')||0);if(!Number.isFinite(after)||after<0)throw accountError('Invalid alert history cursor.');await sendJson(req,res,accounts.alertHistory(user.id,after));return true;}
   if(p==='/api/account/password'&&req.method==='POST'){
    const body=await readJson(req,8192);if(user.provider!=='password'||!await checkPassword(body.currentPassword,user.password_record))throw accountError('Current password is incorrect.',403);await accounts.resetPassword(user.id,user.id,body.password);res.setHeader('Set-Cookie',cookie(sessionName,'',0));await sendJson(req,res,{ok:true,signInAgain:true});return true;
   }
   if(p==='/api/feedback'){
    if(req.method==='GET'){await sendJson(req,res,{items:accounts.feedback(user)});return true;}
    if(req.method==='POST'){accounts.rateLimit('feedback:'+user.id,{limit:30,windowMs:3600000});await sendJson(req,res,accounts.submitFeedback(user,await readJson(req,16000)));return true;}
   }
   if(p==='/api/admin/provider-access'){if(req.method==='GET'){await sendJson(req,res,accounts.providerAccessOverview());return true;}if(req.method==='POST'){await sendJson(req,res,accounts.setProviderAccess(user.id,await readJson(req,4096)));return true;}}
   if(p==='/api/admin/overview'&&req.method==='GET'){await sendJson(req,res,{stats:accounts.stats(),googleAvailable:google.enabled});return true;}
   if(p==='/api/admin/users'){
    if(req.method==='GET'){await sendJson(req,res,{users:accounts.users()});return true;}
    if(req.method==='POST'){const body=await readJson(req,8192);await sendJson(req,res,{user:publicProfile(await accounts.createPasswordUser(body,user.id))});return true;}
   }
   const userMatch=p.match(/^\/api\/admin\/users\/([a-f0-9-]+)(\/password)?$/);
   if(userMatch){
    const id=userMatch[1];
    if(req.method==='PATCH'&&!userMatch[2]){await sendJson(req,res,{user:accounts.changeUser(user.id,id,await readJson(req,8192))});return true;}
    if(req.method==='DELETE'&&!userMatch[2]){const body=await readJson(req,1024);accounts.deleteUser(user.id,id,{blockGoogle:body.blockGoogle===true});await sendJson(req,res,{ok:true});return true;}
    if(req.method==='POST'&&userMatch[2]){await accounts.resetPassword(user.id,id,(await readJson(req,8192)).password);await sendJson(req,res,{ok:true});return true;}
   }
   if(p==='/api/admin/bans'&&req.method==='GET'){await sendJson(req,res,{items:accounts.bannedIdentities()});return true;}
   if(p==='/api/admin/bans'&&req.method==='DELETE'){accounts.clearBan(user.id,(await readJson(req,1024)).label);await sendJson(req,res,{ok:true});return true;}
   const feedbackMatch=p.match(/^\/api\/admin\/feedback\/([a-f0-9-]+)$/);
   if(feedbackMatch&&req.method==='PATCH'){accounts.updateFeedback(user.id,feedbackMatch[1],(await readJson(req,1024)).status);await sendJson(req,res,{ok:true});return true;}
   throw accountError('Account route not found.',404);
  }catch(error){
   if(p==='/auth/google/callback'){res.setHeader('Set-Cookie',cookie(oauthName,'',0));redirect(res,'/login?error='+encodeURIComponent(error.status&&error.status<500?error.message:'Google sign-in could not be completed. Try again.'));return true;}
   res.writeHead(error.status||500,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify({error:error.status?error.message:'Account service unavailable.',...(error.workspace?{workspace:error.workspace}:{})}));return true;
  }
 }
 return {ready,handle,authorize,session,accounts,publicOrigin,googleAvailable:google.enabled,close:()=>accounts.close()};
}
