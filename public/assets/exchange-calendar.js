// NSE cash-equity calendar. Cash candles represent F&O stock underlyings.
// Keep exchange circular references with every calendar update.
export const calendarSources = [
 'https://nsearchives.nseindia.com/content/circulars/CMTR71775.pdf',
 'https://nsearchives.nseindia.com/content/circulars/FAOP72262.pdf',
 'https://nsearchives.nseindia.com/content/circulars/CMTR72349.pdf',
 'https://nsearchives.nseindia.com/content/circulars/CMTR76941.pdf',
];
const holidays = {
 '2026-01-15':'Municipal Corporation Elections', '2026-01-26':'Republic Day',
 '2026-03-03':'Holi', '2026-03-26':'Shri Ram Navami', '2026-03-31':'Shri Mahavir Jayanti',
 '2026-04-03':'Good Friday', '2026-04-14':'Dr. Baba Saheb Ambedkar Jayanti',
 '2026-05-01':'Maharashtra Day', '2026-05-28':'Bakri Id', '2026-06-26':'Muharram',
 '2026-09-14':'Ganesh Chaturthi', '2026-10-02':'Mahatma Gandhi Jayanti',
 '2026-10-20':'Dussehra', '2026-11-10':'Diwali-Balipratipada',
 '2026-11-24':'Prakash Gurpurb Sri Guru Nanak Dev', '2026-12-25':'Christmas',
};
const special = {
 '2026-02-01':{name:'Union Budget special session',open:555,close:930},
 '2026-11-08':{name:'Muhurat trading',open:860,close:930},
};
export const MARKET_TIME_ZONE='Asia/Kolkata';
export const IST_OFFSET_MS=19800000;
export const PREOPEN_REFRESH_MINUTE=540;
export const istDate = (time=Date.now()) => new Date(time+IST_OFFSET_MS).toISOString().slice(0,10);
export const minuteOfDay = (time=Date.now()) => {const d=new Date(time+IST_OFFSET_MS);return d.getUTCHours()*60+d.getUTCMinutes();};
export const sessionTimestamp=(date,minute=0)=>Date.parse(date+'T00:00:00+05:30')+minute*60000;
const stamp=new Intl.DateTimeFormat('en-GB',{timeZone:MARKET_TIME_ZONE,day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const MONTHS=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export const formatISTTimestamp=value=>{
 const ms=value instanceof Date?value.getTime():Number(value);
 if(!Number.isFinite(ms))return stamp.format(new Date(value))+' IST';
 const ist=new Date(ms+IST_OFFSET_MS);
 const d=String(ist.getUTCDate()).padStart(2,'0');
 const m=MONTHS[ist.getUTCMonth()];
 const y=ist.getUTCFullYear();
 const hh=String(ist.getUTCHours()).padStart(2,'0');
 const mm=String(ist.getUTCMinutes()).padStart(2,'0');
 return `${d}-${m}-${y}, ${hh}:${mm} IST`;
};
export const istGreeting=(time=Date.now())=>minuteOfDay(time)<720?'morning':minuteOfDay(time)<1080?'afternoon':'evening';
export function latestTradingSession(now=Date.now()){
 let date=istDate(now),session=exchangeSession(date);if(!session.trading||now<sessionTimestamp(date,session.open))do{date=new Date(sessionTimestamp(date)-86400000+43200000).toISOString().slice(0,10);session=exchangeSession(date);}while(!session.trading);
 return {...session,openAt:sessionTimestamp(date,session.open),closeAt:sessionTimestamp(date,session.close)};
}
export function activeCalendarSessionDate(now=Date.now()){
 let date=istDate(now),session=exchangeSession(date);
 if(!session.trading||now<sessionTimestamp(date,PREOPEN_REFRESH_MINUTE)){
  do{date=new Date(sessionTimestamp(date)-86400000+43200000).toISOString().slice(0,10);session=exchangeSession(date);}while(!session.trading);
 }
 return date;
}
export function nextTradingOpen(now=Date.now()){
 let date=istDate(now),session=exchangeSession(date);while(!session.trading||sessionTimestamp(date,session.open)<=now){date=new Date(sessionTimestamp(date)+86400000+43200000).toISOString().slice(0,10);session=exchangeSession(date);}return sessionTimestamp(date,session.open);
}
export function nextPreopenRefresh(now=Date.now()){
 let date=istDate(now),session=exchangeSession(date);while(!session.trading||sessionTimestamp(date,PREOPEN_REFRESH_MINUTE)<=now){date=new Date(sessionTimestamp(date)+86400000+43200000).toISOString().slice(0,10);session=exchangeSession(date);}return sessionTimestamp(date,PREOPEN_REFRESH_MINUTE);
}
export const clockMinute = minute => `${String(Math.floor(minute/60)).padStart(2,'0')}:${String(minute%60).padStart(2,'0')}`;
export function exchangeSession(date){
 const verified=date.startsWith('2026-'),exception=special[date];
 if(exception)return {date,...exception,kind:'special',trading:true,verified};
 const weekday=new Date(date+'T12:00:00+05:30').getUTCDay();
 const name=holidays[date];
 if(name)return {date,name,kind:'holiday',trading:false,verified};
 if(weekday===0||weekday===6)return {date,name:'Weekend',kind:'weekend',trading:false,verified};
 return {date,name:'Regular session',kind:'regular',open:555,close:930,trading:true,verified};
}
export function candleInSession(time){const s=exchangeSession(istDate(time)),m=minuteOfDay(time);return s.trading&&m>=s.open&&m<s.close;}
export function marketSession(now=Date.now()){
 const session=exchangeSession(istDate(now)),minute=minuteOfDay(now);
 const state=!session.trading?session.kind:minute<session.open?'preopen':minute<session.close?'open':'closed';
 const label=state==='holiday'?'Market holiday · '+session.name:state==='weekend'?'Weekend · last session':state==='preopen'?'Before open · '+(session.kind==='special'?session.name:'last session'):state==='open'?(session.kind==='special'?session.name:'Market session'):(session.kind==='special'?session.name+' closed':'Market closed · last session');
 return {...session,state,marketHours:state==='open',label:label+(!session.verified?' · calendar unverified':'')};
}
