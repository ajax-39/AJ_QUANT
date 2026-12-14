import {createHash} from 'node:crypto';
const LOGIN='https://mis.kotaksecurities.com';
const problem=(message,status=400)=>Object.assign(Error(message),{status});
const text=(value,pattern,label)=>{if(typeof value!=='string'||!pattern.test(value))throw problem('Enter a valid '+label+'.');return value;};
const fingerprint=token=>createHash('sha256').update(token).digest('hex');
const finite=value=>value!==null&&value!==undefined&&String(value).trim()!==''&&Number.isFinite(Number(value))?Number(value):null;
function brokerBase(value){
 const url=new URL(value||LOGIN);
 if(url.protocol!=='https:'||url.username||url.password||url.port||url.search||url.hash||!(url.hostname==='kotaksecurities.com'||url.hostname.endsWith('.kotaksecurities.com')))throw problem('Kotak returned an unsupported data endpoint.',502);
 return url.origin+url.pathname.replace(/\/+$/,'');
}
// Broker secrets and pending login state stay on the server, scoped to the admin.
// TOTP/MPIN are never persisted. Restart, key replacement or expiry clears access.
export class KotakVerification{
 constructor(credentials,{fetchImpl=fetch,now=Date.now}={}){this.credentials=credentials;this.fetch=fetchImpl;this.now=now;this.sessions=new Map();this.busy=new Set();this.revision=0;}
 invalidate(){this.revision++;this.sessions.clear();}
 async current(owner){
  for(const [id,state] of this.sessions)if(state.expiresAt<=this.now())this.sessions.delete(id);
  const credential=await this.credentials.read(),state=this.sessions.get(owner);
  if(state&&(!credential?.token||state.key!==fingerprint(credential.token))){this.sessions.delete(owner);return {credential,state:null};}
  return {credential,state};
 }
 status(state){return {state:state?.authenticated?'authenticated':state?.token?'mpin-required':'authentication-required',authenticated:!!state?.authenticated,expiresAt:state?.expiresAt||null,checkedAt:this.now(),checks:state?.checks||[],activeProvider:'yahoo',scannerConnected:false,message:'Market-data checks use the consumer key. Server-IP checks require TOTP and MPIN. Verification does not activate a Kotak scanning adapter.'};}
 async request(token,url,{method='GET',body,session}={}){
  let response;try{response=await this.fetch(url,{method,redirect:'error',signal:AbortSignal.timeout(15000),headers:{Authorization:token,'neo-fin-key':'neotradeapi','Content-Type':'application/json',...(session?{sid:session.sid,Auth:session.token}:{})},...(body?{body:JSON.stringify(body)}:{})});}catch{throw problem('Kotak could not be reached. Check network connectivity and retry.',502);}
  if(!response.body)throw problem('Kotak returned an empty response.',502);
  if(Number(response.headers.get('content-length'))>2*1024*1024)throw problem('Kotak response is too large for this verification request.',502);
  const parts=[];let size=0;for await(const part of response.body){size+=part.length;if(size>2*1024*1024){throw problem('Kotak response is too large. Use a smaller data window.',502);}parts.push(part);}
  let data;try{data=JSON.parse(Buffer.concat(parts).toString('utf8'));}catch{throw problem('Kotak returned an unexpected response format.',502);}
  const failed=!response.ok||data?.error||data?.Error||data?.fault||data?.['Error Message']||data?.stat==='Not_Ok'||['error','failure','failed'].includes(String(data?.status).toLowerCase());
  if(failed){const error=problem(response.status===429?'Kotak rate limit reached. Wait before retrying.':response.status===401||response.status===403?'Kotak rejected the credentials or session. Authenticate again.':'Kotak rejected this request. Check account permissions, current codes and instrument details.',response.status===429?429:502);error.brokerStatus=response.status;throw error;}
  return data;
 }
 async run(owner,action,input={}){
  if(!owner)throw problem('Administrator access required.',403);
  if(this.busy.has(owner))throw problem('A Kotak request is already running. Wait for it to finish.',409);
  this.busy.add(owner);const revision=this.revision;
  const unchanged=()=>{if(revision!==this.revision)throw problem("The configured key changed. Start verification again.",409);};
  try{
   let {credential,state}=await this.current(owner);
   if(action==='status')return this.status(state);
   if(action==='disconnect'){this.sessions.delete(owner);return this.status(null);}
   if(!credential?.token)throw problem('Configure a Kotak consumer key first.');
   const token=credential.token;
   if(action==='login'){
    const mobileNumber=text(input.mobileNumber,/^\+91[6-9]\d{9}$/,'registered mobile number including +91'),ucc=text(input.ucc,/^[A-Za-z0-9_-]{1,32}$/,'UCC'),totp=text(input.totp,/^\d{6}$/,'current six-digit TOTP');
    this.sessions.delete(owner);
    const result=await this.request(token,LOGIN+'/login/1.0/tradeApiLogin',{method:'POST',body:{mobileNumber,ucc,totp}}),data=result?.data;
    if(!data?.token||!data?.sid)throw problem('Kotak did not accept the login. Check your UCC and current TOTP.',502);
    unchanged();const next={key:fingerprint(token),token:data.token,sid:data.sid,expiresAt:this.now()+5*60000,authenticated:false,checks:[]};this.sessions.set(owner,next);return this.status(next);
   }
   if(action==='validate'){
    if(!state||state.authenticated)throw problem('Start TOTP login before validating the MPIN.');
    const mpin=text(input.mpin,/^\d{6}$/,'six-digit MPIN');
    const result=await this.request(token,LOGIN+'/login/1.0/tradeApiValidate',{method:'POST',body:{mpin},session:state}),data=result?.data;
    if(!data?.token||!data?.sid)throw problem('Kotak did not accept the MPIN. Check it and retry.',502);
    unchanged();const next={key:state.key,token:data.token,sid:data.sid,base:brokerBase(data.baseUrl),authenticated:true,expiresAt:this.now()+30*60000,checks:[]};this.sessions.set(owner,next);return this.status(next);
   }
   if(action!=='probe')throw problem('Unknown verification action.',404);
   if(input.kind==='ip'&&!state?.authenticated)throw problem('Complete TOTP login and MPIN validation first for the server-IP check.',409);
   if(!state){state={key:fingerprint(token),base:LOGIN,expiresAt:this.now()+30*60000,authenticated:false,checks:[]};this.sessions.set(owner,state);}
   const kind=input.kind;let endpoint,summary;
   if(kind==='ip')endpoint=LOGIN+'/login/1.0/get-client-ip';
   else if(kind==='quote'){
    const segment=text(input.segment,/^nse_(cm|fo)$/,'exchange segment'),instrument=text(input.instrument,/^\d{1,12}$/,'instrument token');
    endpoint=(state.base||LOGIN)+'/script-details/1.0/quotes/neosymbol/'+segment+'|'+instrument+'/all';
   }else if(kind==='chain'||kind==='futures'){
    const underlying=text(input.underlying,/^[A-Z0-9&._-]{1,40}$/,'underlying symbol'),query=new URLSearchParams({exchange:'nse_fo',underlying,count:'10',instrument_type:kind==='futures'?'fut':'option'});
    if(input.expiry)query.set('expiry',text(input.expiry,/^[A-Za-z0-9-]{1,24}$/,'expiry'));
    endpoint=(state.base||LOGIN)+'/market-data/1.0/watchlist/option-chain?'+query;
   }else if(kind==='history'){
    const segment=text(input.segment,/^nse_(cm|fo)$/,'exchange segment'),instrument=text(input.instrument,/^\d{1,12}$/,'instrument token');
    const from=text(input.from,/^\d{4}-\d{2}-\d{2}$/,'start date'),to=text(input.to,/^\d{4}-\d{2}-\d{2}$/,'end date');
    if(!Number.isFinite(Date.parse(from))||!Number.isFinite(Date.parse(to))||new Date(from).toISOString().slice(0,10)!==from||new Date(to).toISOString().slice(0,10)!==to||Date.parse(to)<Date.parse(from)||Date.parse(to)-Date.parse(from)>7*86400000)throw problem('Choose a historical window of at most seven days.');
    endpoint=(state.base||LOGIN)+'/market-data/1.0/historical/details?'+new URLSearchParams({neosymbol:segment+'|'+instrument,interval:'1min',fromdate:from,todate:to});
   }else throw problem('Select a supported verification check.');
   const start=this.now();
   try{
    const data=await this.request(token,endpoint,{session:kind==='ip'?state:null});unchanged();
    if(kind==='ip'){
     const value=data?.data?.[0]?.ip??data?.data?.ip??data?.data?.clientIP??data?.data?.clientIp??data?.data?.client_ip??data?.ip??data?.clientIP??(typeof data?.data==='string'?data.data:null);
     if(typeof value!=='string'||!/^[0-9a-fA-F:.]{3,64}$/.test(value))throw problem('Kotak answered, but no recognizable outbound IP was returned.',502);
     summary={outboundIp:value};
    }else{
     const payload=data?.data??data;
     const chainRows=kind==='futures'?(payload?.future_contracts??payload?.fut):kind==='chain'?[...(Array.isArray(payload?.call)?payload.call:[]),...(Array.isArray(payload?.put)?payload.put:[])]:null;
     const rows=Array.isArray(data)?data:Array.isArray(data?.data)?data.data:Array.isArray(data?.data?.candles)?data.data.candles:chainRows;
     if(!rows?.length)throw problem('Kotak answered, but no recognizable data rows were returned. Check instrument, expiry and date permissions.',502);
     summary={rows:rows.length,fields:Array.isArray(rows[0])?['candle tuple']:Object.keys(rows[0]).slice(0,40)};
     if(kind==='quote'){
      const first=rows[0],price=first.ltp??first.last_traded_price,oi=first.open_int??first.oi??first.open_interest;
      if(finite(price)===null)throw problem('Quote returned without a usable price.',502);
      summary.price=Number(price);summary.openInterest=input.segment==='nse_fo'?finite(oi):null;summary.oiVerified=summary.openInterest!==null;
      summary.timestamp=typeof first.lstup_time==='string'?first.lstup_time.slice(0,120):null;
     }
     if(kind==='chain'||kind==='futures'){summary.contracts=rows.map(row=>({instrument:row.inst?.neoSymbol??row.instrument?.neoSymbol??null,expiry:row.inst?.exp??row.inst?.expiryDt??payload?.common_data?.expiryDt??null,price:finite(row.quote?.ltp),oi:finite(row.oi?.cur??row.openInterest?.current),previousOi:finite(row.oi?.prev??row.openInterest?.previous)})).slice(0,20);summary.oiVerified=summary.contracts.some(row=>row.oi!==null);summary.contractsShown=summary.contracts.length;summary.oiUnits='As reported by Kotak; lot/share normalization not verified';if(!summary.contracts.some(row=>row.price!==null&&row.instrument))throw problem('Chain returned without recognizable instruments and prices.',502);}
     if(kind==='history'){const valid=rows.filter(row=>Array.isArray(row)&&row.length>=6&&Number.isFinite(Date.parse(row[0]))&&row.slice(1,6).every(value=>finite(value)!==null));if(valid.length!==rows.length)throw problem('Historical response contains malformed candles.',502);summary.firstCandle=valid[0][0];summary.lastCandle=valid.at(-1)[0];summary.oiVerified=valid.some(row=>row[6]!=null&&Number.isFinite(Number(row[6])));}
    }
    const check={kind,state:'passed',checkedAt:this.now(),elapsedMs:this.now()-start,summary};state.checks=[...state.checks.filter(check=>check.kind!==kind),check];return {...this.status(state),result:check};
   }catch(error){const check={kind,state:'failed',checkedAt:this.now(),elapsedMs:this.now()-start,message:error.message};state.checks=[...state.checks.filter(check=>check.kind!==kind),check];if(error.brokerStatus===401||error.brokerStatus===403){this.sessions.delete(owner);return {...this.status(null),checks:[check],result:check};}return {...this.status(state),result:check};}
  }finally{this.busy.delete(owner);}
 }
}
