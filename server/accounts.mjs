import {initializeProviderAccess,providerAccess,providerAccessOverview,setProviderAccess} from './provider-access.mjs';
import {validateExperience} from '../public/assets/experience-state.js';
import {initializeAlerts,evaluateUserAlerts,userAlertHistory} from './user-alerts.mjs';
import {DatabaseSync} from 'node:sqlite';
import {randomBytes,randomUUID,createHash,createHmac,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {promisify} from 'node:util';
const scrypt=promisify(scryptCallback);
export const accountError=(message,status=400)=>Object.assign(Error(message),{status});
const digest=value=>createHash('sha256').update(value).digest('hex');
const json=value=>JSON.stringify(value);
const email=value=>String(value||'').trim().toLowerCase();
export const publicProfile=user=>user?{id:user.id,username:user.username,name:user.name,email:user.email,role:user.role,status:user.status,provider:user.provider,picture:user.picture,createdAt:user.created_at,lastLoginAt:user.last_login_at,google:user.google_profile?JSON.parse(user.google_profile):null}:null;
export async function passwordRecord(password){
 if(typeof password!=='string'||password.length<15||password.length>128)throw accountError('Use a password or passphrase between 15 and 128 characters.');
 const salt=randomBytes(24).toString('hex'),hash=await scrypt(password,salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024});
 return json({scheme:'scrypt-v1',salt,hash:hash.toString('hex')});
}
const dummyRecord=await passwordRecord(randomBytes(32).toString('base64url'));
export async function checkPassword(password,record){
 const parsed=JSON.parse(record||dummyRecord),valid=typeof password==='string'&&password.length<=128;
 const hash=await scrypt(valid?password:'',parsed.salt,64,{N:16384,r:8,p:1,maxmem:64*1024*1024}),expected=Buffer.from(parsed.hash,'hex');
 return !!record&&valid&&expected.length===hash.length&&timingSafeEqual(expected,hash);
}
export class Accounts{
 constructor(directory,{now=Date.now}={}){
  mkdirSync(directory,{recursive:true,mode:0o700});this.now=now;
  const keyfile=path.join(directory,'server.key');try{writeFileSync(keyfile,randomBytes(32),{flag:'wx',mode:0o600});}catch(error){if(error.code!=='EEXIST')throw error;}
  this.key=readFileSync(keyfile);if(this.key.length!==32)throw Error('Invalid account signing key; restore its backup.');
  this.db=new DatabaseSync(path.join(directory,'accounts.sqlite'));
  this.db.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;");
  this.db.exec([
   "CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY,username TEXT UNIQUE,name TEXT NOT NULL,email TEXT,provider TEXT NOT NULL CHECK(provider IN ('password','google')),google_subject TEXT UNIQUE,google_profile TEXT,picture TEXT,password_record TEXT,role TEXT NOT NULL CHECK(role IN ('admin','user')),status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','banned')),created_at INTEGER NOT NULL,last_login_at INTEGER);",
   "CREATE TABLE IF NOT EXISTS sessions(id_hash TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL);",
   "CREATE TABLE IF NOT EXISTS workspaces(user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,revision INTEGER NOT NULL DEFAULT 0,data TEXT NOT NULL DEFAULT '{}');",
   "CREATE TABLE IF NOT EXISTS bans(kind TEXT NOT NULL,identity_hash TEXT NOT NULL,label TEXT,reason TEXT,created_at INTEGER NOT NULL,PRIMARY KEY(kind,identity_hash));",
   "CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,user_id TEXT REFERENCES users(id) ON DELETE SET NULL,category TEXT NOT NULL,title TEXT NOT NULL,body TEXT NOT NULL,context TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'new',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);",
   "CREATE TABLE IF NOT EXISTS oauth_states(state_hash TEXT PRIMARY KEY,binding_hash TEXT NOT NULL,nonce TEXT NOT NULL,verifier TEXT NOT NULL,expires_at INTEGER NOT NULL);",
   "CREATE TABLE IF NOT EXISTS rate_limits(key TEXT PRIMARY KEY,count INTEGER NOT NULL,reset_at INTEGER NOT NULL);",
   "CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY,actor_id TEXT,action TEXT NOT NULL,target_id TEXT,at INTEGER NOT NULL);",
   "CREATE TABLE IF NOT EXISTS signup_events(user_id TEXT PRIMARY KEY,provider TEXT NOT NULL,created_at INTEGER NOT NULL);",
   "INSERT OR IGNORE INTO signup_events(user_id,provider,created_at) SELECT id,provider,created_at FROM users;",
   "CREATE INDEX IF NOT EXISTS feedback_user ON feedback(user_id,created_at);",
   "CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires_at);"
  ].join('\n'));
  initializeAlerts(this);initializeProviderAccess(this);this.cleanup();
 }
 sql(query,...values){return this.db.prepare(query).run(...values);}
 one(query,...values){return this.db.prepare(query).get(...values);}
 all(query,...values){return this.db.prepare(query).all(...values);}
 atomic(fn){this.db.exec('BEGIN IMMEDIATE');try{const result=fn();this.db.exec('COMMIT');return result;}catch(error){this.db.exec('ROLLBACK');throw error;}}
 identity(kind,value){return createHmac('sha256',this.key).update(kind+'\0'+value).digest('hex');}
 cleanup(){const now=this.now();for(const [table,column]of [['sessions','expires_at'],['oauth_states','expires_at'],['rate_limits','reset_at']])this.sql('DELETE FROM '+table+' WHERE '+column+' <= ?',now);}
 rateLimit(key,{limit=10,windowMs=15*60000}={}){
  const now=this.now(),hashed=this.identity('rate',key),entry=this.one('SELECT * FROM rate_limits WHERE key=?',hashed);
  if(entry&&entry.reset_at>now&&entry.count>=limit)throw accountError('Too many attempts. Try again later.',429);
  this.sql('INSERT INTO rate_limits(key,count,reset_at) VALUES(?,1,?) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN reset_at<=? THEN 1 ELSE count+1 END,reset_at=CASE WHEN reset_at<=? THEN excluded.reset_at ELSE reset_at END',hashed,now+windowMs,now,now);
  if(!this.lastCleanup||now-this.lastCleanup>60000){this.cleanup();this.lastCleanup=now;}
 }
 user(id){return this.one('SELECT * FROM users WHERE id=?',id);}
 audit(actor,action,target){this.sql('INSERT INTO audit(actor_id,action,target_id,at) VALUES(?,?,?,?)',actor||null,action,target||null,this.now());}
 async createPasswordUser({username,password,name,role='user'},actor=null){
  username=String(username||'').trim().toLowerCase();name=String(name||username).trim();
  if(!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username))throw accountError('User IDs need 3–32 letters, numbers, dots, underscores or hyphens.');
  if(!name||name.length>100||!['admin','user'].includes(role))throw accountError('Invalid account details.');
  const passwordHash=await passwordRecord(password);
  return this.atomic(()=>{if(this.one('SELECT id FROM users WHERE username=?',username))throw accountError('That user ID is already in use.',409);const id=randomUUID();this.sql("INSERT INTO users(id,username,name,provider,password_record,role,created_at) VALUES(?,?,?,'password',?,?,?)",id,username,name,passwordHash,role,this.now());this.sql('INSERT INTO signup_events(user_id,provider,created_at) VALUES(?,?,?)',id,'password',this.now());this.audit(actor,'create-password-account',id);return this.user(id);});
 }
 async bootstrap(file){
  if(this.one('SELECT id FROM users LIMIT 1'))return false;
  if(!file)return false;const value=JSON.parse(readFileSync(file,'utf8'));
  await this.createPasswordUser({...value,role:'admin'});return true;
 }
 async login(username,password,options={}){
  const user=this.one("SELECT * FROM users WHERE username=? AND provider='password'",String(username||'').trim().toLowerCase());
  if(!await checkPassword(password,user?.password_record))throw accountError('User ID or password is incorrect.',401);
  if(user.status!=='active')throw accountError('This account is suspended. Contact an administrator.',403);
  return this.createSession(user,options);
 }
 createSession(user,{remember=false}={}){
  const token=randomBytes(32).toString('base64url'),now=this.now(),expiresAt=now+(remember?30:7)*86400000;
  this.atomic(()=>{this.sql('INSERT INTO sessions(id_hash,user_id,expires_at,created_at) VALUES(?,?,?,?)',digest(token),user.id,expiresAt,now);this.sql('UPDATE users SET last_login_at=? WHERE id=?',now,user.id);});
  return {token,expiresAt,user:this.user(user.id),csrf:this.csrf(token)};
 }
 csrf(token){return this.identity('csrf',token);}
 session(token){
  if(typeof token!=='string'||token.length>128||!token)return null;
  const row=this.one("SELECT users.*,sessions.expires_at FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.id_hash=? AND sessions.expires_at>? AND users.status='active'",digest(token),this.now());
  return row?{user:row,expiresAt:row.expires_at,csrf:this.csrf(token)}:null;
 }
 revoke(token){if(token)this.sql('DELETE FROM sessions WHERE id_hash=?',digest(token));}
 workspace(id){const row=this.one('SELECT * FROM workspaces WHERE user_id=?',id);return {revision:row?.revision||0,data:row?JSON.parse(row.data):{}};}
 saveWorkspace(id,revision,changes){
  if(!Number.isSafeInteger(revision)||!changes||typeof changes!=='object'||Array.isArray(changes))throw accountError('Invalid workspace update.');
  if(changes.ux!==undefined)try{changes={...changes,ux:validateExperience(changes.ux)};}catch(error){throw accountError(error.message);}
  const keys=Object.keys(changes),allowed=new Set(['journal','watchlist','theme','preferences','sidebarCollapsed','scannerOptions','flowProjection','ux']);
  if(keys.some(k=>!allowed.has(k))||json(changes).length>3*1024*1024)throw accountError('Workspace update is too large or contains unknown fields.');
  if(changes.journal!==undefined&&(!Array.isArray(changes.journal)||changes.journal.length>10000||changes.journal.some(t=>!t||typeof t.id!=='string'||typeof t.symbol!=='string'||!(Number(t.quantity)>0)||!(Number(t.entry)>0))))throw accountError('Invalid journal records.');
  if(changes.watchlist!==undefined&&(!Array.isArray(changes.watchlist)||changes.watchlist.length>1500||changes.watchlist.some(s=>typeof s!=='string'||!/^[A-Z0-9&._-]{1,35}$/.test(s))))throw accountError('Invalid watchlist.');
  return this.atomic(()=>{const old=this.workspace(id);if(old.revision!==revision)throw Object.assign(accountError('Your workspace changed in another session. Review it before replacing data.',409),{workspace:old});const next={revision:revision+1,data:{...old.data,...changes}};this.sql('INSERT INTO workspaces(user_id,revision,data) VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,data=excluded.data',id,next.revision,json(next.data));return next;});
 }
 googleBan(profile,reason){for(const [kind,value]of [['google-sub',profile.sub],['google-email',email(profile.email)]])if(value)this.sql('INSERT OR REPLACE INTO bans(kind,identity_hash,label,reason,created_at) VALUES(?,?,?,?,?)',kind,this.identity(kind,value),email(profile.email)||'Google identity',reason,this.now());}
 googleUser(profile){
  if(typeof profile.sub!=='string'||!profile.sub||typeof profile.email!=='string'||profile.email_verified!==true)throw accountError('Google did not provide a verified identity.',403);
  const normalized=email(profile.email);for(const [kind,value]of [['google-sub',profile.sub],['google-email',normalized]])if(this.one('SELECT 1 FROM bans WHERE kind=? AND identity_hash=?',kind,this.identity(kind,value)))throw accountError('This Google identity is blocked. Contact an administrator.',403);
  const safe={};for(const key of ['sub','email','email_verified','name','given_name','family_name','picture','locale','hd'])if(profile[key]!==undefined){if((key==='email_verified'?typeof profile[key]!=='boolean':typeof profile[key]!=='string')||(typeof profile[key]==='string'&&profile[key].length>2048))throw accountError('Invalid Google profile.');safe[key]=profile[key];}
  let picture=null;try{const url=new URL(safe.picture);if(url.protocol==='https:'&&url.hostname.endsWith('.googleusercontent.com'))picture=url.href;}catch{}
  return this.atomic(()=>{let user=this.one('SELECT * FROM users WHERE google_subject=?',profile.sub);if(user&&user.status!=='active')throw accountError('This account is suspended.',403);
   if(!user){const id=randomUUID();this.sql("INSERT INTO users(id,name,email,provider,google_subject,google_profile,picture,role,created_at) VALUES(?,?,?,'google',?,?,?,'user',?)",id,String(safe.name||normalized).slice(0,100),normalized,profile.sub,json(safe),picture,this.now());user=this.user(id);this.sql('INSERT INTO signup_events(user_id,provider,created_at) VALUES(?,?,?)',id,'google',this.now());this.audit(null,'google-signup',id);}
   else{this.sql('UPDATE users SET name=?,email=?,google_profile=?,picture=? WHERE id=?',String(safe.name||normalized).slice(0,100),normalized,json(safe),picture,user.id);user=this.user(user.id);}return user;});
 }
 users(){return this.all('SELECT * FROM users ORDER BY created_at DESC').map(publicProfile);}
 protectAdministrator(user,{role=user.role,status=user.status,deleting=false}={}){
  if(user.role==='admin'&&user.status==='active'&&(role!=='admin'||status!=='active'||deleting)&&this.one("SELECT count(*) AS n FROM users WHERE role='admin' AND status='active'").n<=1)throw accountError('Keep at least one active administrator.',409);
 }
 changeUser(actor,id,{role,status,name}){
  return this.atomic(()=>{const user=this.user(id);if(!user)throw accountError('Account not found.',404);
   role??=user.role;status??=user.status;name??=user.name;
   if(!['admin','user'].includes(role)||!['active','banned'].includes(status)||typeof name!=='string'||!name.trim()||name.length>100)throw accountError('Invalid account change.');
   this.protectAdministrator(user,{role,status});this.sql('UPDATE users SET role=?,status=?,name=? WHERE id=?',role,status,name.trim(),id);
   if(status==='banned'){this.sql('DELETE FROM sessions WHERE user_id=?',id);if(user.provider==='google')this.googleBan(JSON.parse(user.google_profile),'Account suspended by administrator');}
   else if(user.provider==='google'){for(const [kind,value]of [['google-sub',user.google_subject],['google-email',email(user.email)]])this.sql('DELETE FROM bans WHERE kind=? AND identity_hash=?',kind,this.identity(kind,value));}
   this.audit(actor,'update-account',id);return publicProfile(this.user(id));});
 }
 deleteUser(actor,id,{blockGoogle=false}={}){
  this.atomic(()=>{const user=this.user(id);if(!user)throw accountError('Account not found.',404);this.protectAdministrator(user,{deleting:true});if(blockGoogle&&user.provider==='google')this.googleBan(JSON.parse(user.google_profile),'Deleted account: re-registration blocked');this.sql('DELETE FROM users WHERE id=?',id);this.audit(actor,'delete-account',id);});
 }
 bannedIdentities(){return this.all('SELECT label,reason,min(created_at) AS createdAt FROM bans GROUP BY label,reason ORDER BY createdAt DESC');}
 clearBan(actor,label){if(typeof label!=='string'||label.length>320)throw accountError('Invalid blocked identity.');this.sql('DELETE FROM bans WHERE label=?',label);this.audit(actor,'clear-google-ban',label);}
 async resetPassword(actor,id,password){const hash=await passwordRecord(password);this.atomic(()=>{const user=this.user(id);if(!user||user.provider!=='password')throw accountError('Choose a password account.',404);this.sql('UPDATE users SET password_record=? WHERE id=?',hash,id);this.sql('DELETE FROM sessions WHERE user_id=?',id);this.audit(actor,'reset-password',id);});}
 stats(){return {total:this.one('SELECT count(*) AS n FROM users').n,google:this.one("SELECT count(*) AS n FROM users WHERE provider='google'").n,password:this.one("SELECT count(*) AS n FROM users WHERE provider='password'").n,banned:this.one("SELECT count(*) AS n FROM users WHERE status='banned'").n,admins:this.one("SELECT count(*) AS n FROM users WHERE role='admin' AND status='active'").n,feedbackNew:this.one("SELECT count(*) AS n FROM feedback WHERE status='new'").n,signups:this.all("SELECT date(created_at/1000,'unixepoch','+330 minutes') AS day,provider,count(*) AS count FROM signup_events WHERE created_at>=? GROUP BY day,provider ORDER BY day",this.now()-30*86400000)};}
 submitFeedback(user,{category,title,body,context={}}){
  if(!['Bug','Feature idea','Data issue'].includes(category)||typeof title!=='string'||!title.trim()||title.length>150||typeof body!=='string'||!body.trim()||body.length>8000||json(context).length>4000)throw accountError('Add a category, title and details within the displayed limits.');
  const id=randomUUID(),now=this.now();this.sql('INSERT INTO feedback(id,user_id,category,title,body,context,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)',id,user.id,category,title.trim(),body.trim(),json(context),now,now);return {id,status:'new',createdAt:now};
 }
 feedback(user){return this.all('SELECT feedback.*,users.name AS author,users.email AS author_email FROM feedback LEFT JOIN users ON users.id=feedback.user_id '+(user.role==='admin'?'':'WHERE feedback.user_id=? ')+'ORDER BY created_at DESC LIMIT 500',...(user.role==='admin'?[]:[user.id])).map(row=>({...row,context:JSON.parse(row.context)}));}
 updateFeedback(actor,id,status){if(!['new','in-progress','resolved'].includes(status))throw accountError('Invalid issue status.');if(!this.sql('UPDATE feedback SET status=?,updated_at=? WHERE id=?',status,this.now(),id).changes)throw accountError('Issue not found.',404);this.audit(actor,'feedback-'+status,id);}
 createOAuthState(){const state=randomBytes(32).toString('base64url'),binding=randomBytes(32).toString('base64url'),nonce=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');this.sql('INSERT INTO oauth_states(state_hash,binding_hash,nonce,verifier,expires_at) VALUES(?,?,?,?,?)',digest(state),digest(binding),nonce,verifier,this.now()+10*60000);return {state,binding,nonce,verifier,challenge:createHash('sha256').update(verifier).digest('base64url')};}
 consumeOAuthState(state,binding){return this.atomic(()=>{const row=this.one('SELECT * FROM oauth_states WHERE state_hash=?',digest(String(state||'')));if(!row||row.expires_at<=this.now()||row.binding_hash!==digest(String(binding||'')))throw accountError('Google sign-in expired or could not be verified. Try again.',400);this.sql('DELETE FROM oauth_states WHERE state_hash=?',row.state_hash);return row;});}
 providerAccess(user,providerId='kotak-neo'){return providerAccess(this,user,providerId);}
 providerAccessOverview(){return providerAccessOverview(this);}
 setProviderAccess(actor,input){return setProviderAccess(this,actor,input);}
 observeMarket(rows,status){return evaluateUserAlerts(this,rows,status);}
 alertHistory(userId,after=0){return userAlertHistory(this,userId,after);}
 close(){this.db.close();}
}
