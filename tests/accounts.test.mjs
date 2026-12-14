import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {Accounts,publicProfile} from '../server/accounts.mjs';
import {createAuthentication} from '../server/auth.mjs';
const password='A private test passphrase 2026';
async function withAccounts(fn){const directory=await mkdtemp(path.join(os.tmpdir(),'orderbook-auth-'));const accounts=new Accounts(directory);try{await fn(accounts,directory);}finally{accounts.close();assert.match(path.basename(directory),/^orderbook-auth-/);await rm(directory,{recursive:true,force:true});}}
test('password accounts verify salted hashes, keep secrets out of profiles, and survive reopen',async()=>withAccounts(async(accounts,directory)=>{
 const admin=await accounts.createPasswordUser({username:'admin',password,role:'admin'}),user=await accounts.createPasswordUser({username:'trader',password});
 assert.notEqual(admin.password_record,user.password_record);assert.ok(!admin.password_record.includes(password));assert.equal(publicProfile(user).password_record,undefined);
 await assert.rejects(accounts.login('trader','wrong password'),{status:401});const session=await accounts.login('trader',password);assert.equal(accounts.session(session.token).user.id,user.id);
 const reopened=new Accounts(directory);try{assert.equal(reopened.session(session.token).user.id,user.id);}finally{reopened.close();}
}));
test('workspaces are isolated and concurrent revisions cannot silently replace newer data',async()=>withAccounts(async accounts=>{
 const a=await accounts.createPasswordUser({username:'alpha',password}),b=await accounts.createPasswordUser({username:'beta',password});
 accounts.saveWorkspace(a.id,0,{watchlist:['SBIN'],journal:[{id:'t1',symbol:'SBIN',quantity:1,entry:100}]});assert.deepEqual(accounts.workspace(b.id),{revision:0,data:{}});
 assert.throws(()=>accounts.saveWorkspace(a.id,0,{watchlist:['TCS']}),{status:409});assert.deepEqual(accounts.workspace(a.id).data.watchlist,['SBIN']);
 assert.throws(()=>accounts.saveWorkspace(a.id,1,{role:'admin'}),{status:400});
}));
test('bans revoke existing sessions and the last active administrator is retained',async()=>withAccounts(async accounts=>{
 const admin=await accounts.createPasswordUser({username:'admin',password,role:'admin'}),user=await accounts.createPasswordUser({username:'trader',password}),session=accounts.createSession(user);
 accounts.changeUser(admin.id,user.id,{status:'banned'});assert.equal(accounts.session(session.token),null);await assert.rejects(accounts.login('trader',password),{status:403});
 for(const fn of [()=>accounts.changeUser(admin.id,admin.id,{role:'user'}),()=>accounts.changeUser(admin.id,admin.id,{status:'banned'}),()=>accounts.deleteUser(admin.id,admin.id)])assert.throws(fn,{status:409});
}));
test('deleted blocked Google identities cannot register again, while an explicit unban permits it',async()=>withAccounts(async accounts=>{
 const admin=await accounts.createPasswordUser({username:'admin',password,role:'admin'}),profile={sub:'google-verified-123',email:'trader@example.com',email_verified:true,name:'Trader',picture:'https://lh3.googleusercontent.com/photo'};
 const user=accounts.googleUser(profile);assert.equal(user.role,'user');accounts.deleteUser(admin.id,user.id,{blockGoogle:true});assert.equal(accounts.user(user.id),undefined);assert.throws(()=>accounts.googleUser(profile),{status:403});assert.throws(()=>accounts.googleUser({...profile,sub:'another-sub'}),{status:403});
 accounts.clearBan(admin.id,profile.email);assert.notEqual(accounts.googleUser(profile).id,user.id);assert.throws(()=>accounts.googleUser({...profile,email_verified:false}),{status:403});
}));
test('feedback is private per user, available to administrators, and retained without a deleted profile',async()=>withAccounts(async accounts=>{
 const admin=await accounts.createPasswordUser({username:'admin',password,role:'admin'}),a=await accounts.createPasswordUser({username:'alpha',password}),b=await accounts.createPasswordUser({username:'beta',password});
 const issue=accounts.submitFeedback(a,{category:'Bug',title:'A chart issue',body:'Steps to reproduce'});assert.equal(accounts.feedback(a).length,1);assert.equal(accounts.feedback(b).length,0);assert.equal(accounts.feedback(admin).length,1);
 accounts.updateFeedback(admin.id,issue.id,'resolved');assert.equal(accounts.feedback(a)[0].status,'resolved');accounts.deleteUser(admin.id,a.id);assert.equal(accounts.feedback(admin)[0].author,null);assert.equal(accounts.workspace(a.id).revision,0);
}));
test('OAuth state is bound to its initiating cookie, expires and can be consumed only once',async()=>withAccounts(async accounts=>{
 const flow=accounts.createOAuthState();assert.throws(()=>accounts.consumeOAuthState(flow.state,'foreign-binding'),{status:400});assert.equal(accounts.consumeOAuthState(flow.state,flow.binding).verifier,flow.verifier);assert.throws(()=>accounts.consumeOAuthState(flow.state,flow.binding),{status:400});
 const expired=accounts.createOAuthState();accounts.sql('UPDATE oauth_states SET expires_at=0');assert.throws(()=>accounts.consumeOAuthState(expired.state,expired.binding),{status:400});
}));
test('password reset invalidates every session and rate limits persist between account-store instances',async()=>withAccounts(async(accounts,directory)=>{
 const user=await accounts.createPasswordUser({username:'trader',password}),first=accounts.createSession(user),second=accounts.createSession(user);await accounts.resetPassword('admin',user.id,'Replacement private passphrase');assert.equal(accounts.session(first.token),null);assert.equal(accounts.session(second.token),null);assert.ok(await accounts.login('trader','Replacement private passphrase'));
 accounts.rateLimit('known-test-ip',{limit:1});const reopened=new Accounts(directory);try{assert.throws(()=>reopened.rateLimit('known-test-ip',{limit:1}),{status:429});}finally{reopened.close();}
}));
async function withAuthServer(fn,{env={},fetchImpl,verifyGoogleToken}={}){
 const directory=await mkdtemp(path.join(os.tmpdir(),'orderbook-auth-http-')),bootstrap=path.join(directory,'bootstrap.json');await writeFile(bootstrap,JSON.stringify({username:'admin',password}));let auth;
 const server=http.createServer(async(req,res)=>{if(await auth.handle(req,res,new URL(req.url,'http://127.0.0.1')))return;try{auth.authorize(req);res.writeHead(200);res.end('private market data');}catch(error){res.writeHead(error.status);res.end(error.message);}});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+server.address().port;auth=createAuthentication(directory,{origin,env:{...env,ORDERBOOK_BOOTSTRAP_ADMIN:bootstrap},fetchImpl,verifyGoogleToken});await auth.ready;
 try{await fn({auth,origin,request:(p,options)=>fetch(origin+p,{redirect:'manual',...options})});}finally{await new Promise(resolve=>server.close(resolve));auth.close();assert.match(path.basename(directory),/^orderbook-auth-http-/);await rm(directory,{recursive:true,force:true});}
}
const getCookie=response=>response.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ');
test('HTTP sessions enforce roles, CSRF, origin and account ownership rather than trusting client-supplied IDs',async()=>withAuthServer(async({auth,origin,request})=>{
 assert.equal((await request('/api/market/board')).status,401);
 const login=await request('/auth/login',{method:'POST',headers:{Origin:origin,'x-orderbook-request':'1','Content-Type':'application/json'},body:JSON.stringify({username:'admin',password})});assert.equal(login.status,200);const cookie=getCookie(login),identity=await login.json(),headers={Cookie:cookie,Origin:origin,'x-orderbook-request':'1','x-orderbook-csrf':identity.csrf,'Content-Type':'application/json'};
 const created=await request('/api/admin/users',{method:'POST',headers,body:JSON.stringify({username:'trader',password})});assert.equal(created.status,200);const user=(await created.json()).user;assert.equal(user.password_record,undefined);
 assert.equal((await request('/api/admin/users',{method:'POST',headers:{...headers,'x-orderbook-csrf':'wrong'},body:'{}'})).status,403);assert.equal((await request('/api/admin/users',{method:'POST',headers:{...headers,Origin:'https://foreign.example'},body:'{}'})).status,403);
 const userLogin=await request('/auth/login',{method:'POST',headers:{Origin:origin,'x-orderbook-request':'1','Content-Type':'application/json'},body:JSON.stringify({username:'trader',password})}),userCookie=getCookie(userLogin),userIdentity=await userLogin.json(),userHeaders={...headers,Cookie:userCookie,'x-orderbook-csrf':userIdentity.csrf};
 assert.equal((await request('/api/admin/users',{headers:{Cookie:userCookie}})).status,403);assert.equal((await request('/api/admin/provider-access',{headers:{Cookie:userCookie}})).status,403);assert.equal((await request('/api/admin/provider-access',{method:'POST',headers:{...headers,'x-orderbook-csrf':'wrong'},body:JSON.stringify({defaultAllowed:true})})).status,403);assert.equal((await request('/api/admin/provider-access',{method:'POST',headers,body:JSON.stringify({userId:user.id,mode:'allow'})})).status,200);assert.equal((await request('/api/account/me',{headers:{Cookie:userCookie}}).then(r=>r.json())).providerAccess.allowed,true);assert.equal((await request('/api/admin/provider-access',{method:'POST',headers,body:JSON.stringify({userId:user.id,mode:'deny'})})).status,200);assert.equal((await request('/api/account/me',{headers:{Cookie:userCookie}}).then(r=>r.json())).providerAccess.allowed,false);
 const saved=await request('/api/account/workspace',{method:'PUT',headers:userHeaders,body:JSON.stringify({userId:identity.user.id,revision:0,changes:{watchlist:['SBIN']}})});assert.equal(saved.status,200);assert.deepEqual(auth.accounts.workspace(identity.user.id).data,{});assert.deepEqual(auth.accounts.workspace(user.id).data.watchlist,['SBIN']);
 await request('/api/admin/users/'+user.id,{method:'PATCH',headers,body:JSON.stringify({status:'banned'})});assert.equal((await request('/api/account/me',{headers:{Cookie:userCookie}})).status,401);
 const logout=await request('/auth/logout',{method:'POST',headers,body:'{}'});assert.equal(logout.status,200);assert.equal((await request('/api/account/me',{headers:{Cookie:cookie}})).status,401);
}));
test('Google is explicitly unavailable without credentials; no anonymous password-signup endpoint exists',async()=>withAuthServer(async({request,auth})=>{
 assert.equal((await request('/auth/status').then(r=>r.json())).googleAvailable,false);assert.equal((await request('/auth/google/start')).status,503);const before=auth.accounts.users().length;assert.notEqual((await request('/auth/register',{method:'POST',body:'{}'})).status,200);assert.equal(auth.accounts.users().length,before);
}));
