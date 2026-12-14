const finite=n=>typeof n==='number'&&Number.isFinite(n);
const unavailable=(reason,extra={})=>({available:false,reason,...extra});
import {istDate} from './exchange-calendar.js';
const day=value=>typeof value==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
export function validateDerivativeSnapshot(input){
 if(input?.dataType&&input.dataType!=='snapshot')throw Error('Use the exchange EOD importer for end-of-day data; it cannot supply intraday OI snapshots.');
 if(!input||input.version!==1||!['futures','options'].includes(input.kind))throw Error('Expected a version 1 futures/options snapshot.');
 if(typeof input.source!=='string'||!input.source.trim()||typeof input.reference!=='string'||!input.reference.trim())throw Error('Source and capture reference are required.');
 if(!finite(input.at)||!Number.isSafeInteger(input.at)||input.at<1e12)throw Error('Snapshot time must be Unix milliseconds.');
 if(!Array.isArray(input.contracts)||!input.contracts.length)throw Error('No contracts supplied.');
 const seen=new Set(),contracts=input.contracts.map(contract=>{
  const c={...contract};
  if(typeof c.symbol!=='string'||!/^[A-Z0-9&._-]{1,35}$/.test(c.symbol)||!day(c.expiry))throw Error('Invalid underlying symbol or expiry.');
  if(c.expiry<istDate(input.at))throw Error('Expired contract in current snapshot.');
  if(!finite(c.price)||c.price<=0||!finite(c.oi)||c.oi<0||!Number.isSafeInteger(c.lotSize)||c.lotSize<1)throw Error('Positive price/lot size and non-negative OI are required.');
  if(!Number.isSafeInteger(c.oi))throw Error('OI must be a safe whole-number count in the declared unit.');
  if(!['contracts','underlying'].includes(c.oiUnit))throw Error('OI unit must be contracts or underlying.');
  if(input.kind==='options'&&(!['call','put'].includes(c.side)||!finite(c.strike)||c.strike<=0))throw Error('Options require call/put side and a positive strike.');
  if(input.kind==='futures'&&(c.side!=null||c.strike!=null))throw Error('A futures row cannot contain an option strike or side.');
  const key=[c.symbol,c.expiry,c.side??'',c.strike??''].join('|');if(seen.has(key))throw Error('Duplicate contract '+key);seen.add(key);
  return {...c,key,oiUnderlying:c.oi*(c.oiUnit==='contracts'?c.lotSize:1)};
 });
 if(contracts.some(c=>!Number.isSafeInteger(c.oiUnderlying))||!Number.isSafeInteger(contracts.reduce((sum,c)=>sum+c.oiUnderlying,0)))throw Error('OI conversion or aggregation exceeds safe whole-number precision.');
 const expected=input.expectedContracts;
 if(expected!=null&&(!Number.isSafeInteger(expected)||expected<contracts.length))throw Error('Expected contract count is smaller than the supplied set.');
 return {...input,source:input.source.trim(),reference:input.reference.trim(),contracts,complete:input.complete===true&&expected===contracts.length,verified:false};
}
export function futuresBuildup(before,after,symbol,{maxAgeMs=120000,now=after?.at}={}){
 if(!before||!after)return unavailable('Two genuine futures snapshots are required.');
 if(before.kind!=='futures'||after.kind!=='futures'||before.source!==after.source)return unavailable('Snapshots must come from the same futures source.');
 if(!(after.at>before.at)||now-after.at>maxAgeMs||after.at>now)return unavailable('Invalid ordering, future timestamp or stale snapshot.');
 if(!before.complete||!after.complete)return unavailable('Contract coverage is incomplete.');
 const old=before.contracts.filter(c=>c.symbol===symbol).sort((a,b)=>a.expiry.localeCompare(b.expiry)),rows=after.contracts.filter(c=>c.symbol===symbol).sort((a,b)=>a.expiry.localeCompare(b.expiry));
 if(!rows.length||old.length!==rows.length||rows.some((c,i)=>c.key!==old[i]?.key||c.lotSize!==old[i].lotSize))return unavailable('Rollover or changed contract set: a matching-window baseline is required.');
 const previousOI=old.reduce((n,c)=>n+c.oiUnderlying,0),oi=rows.reduce((n,c)=>n+c.oiUnderlying,0);
 if(!previousOI)return unavailable('Previous aggregate OI is zero.');
 const priceChange=rows[0].price-old[0].price,oiChange=oi-previousOI;
 const label=priceChange===0||oiChange===0?'UNCHANGED':priceChange>0?(oiChange>0?'LONG BUILD-UP':'SHORT COVERING'):(oiChange>0?'SHORT BUILD-UP':'LONG UNWINDING');
 return {available:true,label,priceChange,priceChangePercent:priceChange/old[0].price*100,oiChange,oiChangePercent:oiChange/previousOI*100,oi,previousOI,oiUnit:'underlying',nearExpiry:rows[0].expiry,contracts:rows.map(c=>c.key),from:before.at,to:after.at,source:after.source,reference:after.reference,verified:false};
}
export function optionPositioning(snapshot,symbol,expiry,{now=snapshot?.at,maxAgeMs=120000}={}){
 if(!snapshot||snapshot.kind!=='options')return unavailable('A genuine option-chain snapshot is required.');
 if(snapshot.at>now||now-snapshot.at>maxAgeMs)return unavailable('Option-chain snapshot is stale or future-dated.');
 if(!snapshot.complete)return unavailable('Option-chain contract coverage is incomplete.');
 const rows=snapshot.contracts.filter(c=>c.symbol===symbol&&c.expiry===expiry),calls=rows.filter(c=>c.side==='call'),puts=rows.filter(c=>c.side==='put');
 if(!calls.length||!puts.length)return unavailable('Both put and call rows are required for this expiry.');
 const callOI=calls.reduce((n,c)=>n+c.oiUnderlying,0),putOI=puts.reduce((n,c)=>n+c.oiUnderlying,0),maximum=rows=>{const max=Math.max(...rows.map(c=>c.oiUnderlying));return rows.filter(c=>c.oiUnderlying===max&&max>0).map(c=>c.strike).sort((a,b)=>a-b);};
 return {available:true,expiry,source:snapshot.source,reference:snapshot.reference,at:snapshot.at,callOI,putOI,pcr:callOI?putOI/callOI:null,pcrReason:callOI?null:'Call OI is zero.',putSupportStrikes:maximum(puts),callResistanceStrikes:maximum(calls),profile:rows.map(c=>({strike:c.strike,side:c.side,oi:c.oiUnderlying})).sort((a,b)=>a.strike-b.strike||a.side.localeCompare(b.side)),oiUnit:'underlying',label:'OPTION POSITIONING (not structural order blocks)',verified:false};
}
export function oiAccumulationZone(before,after,symbol){
 const signal=futuresBuildup(before,after,symbol);
 if(!signal.available)return signal;
 if(signal.oiChange<=0||signal.priceChange===0)return unavailable('OI did not increase with a directional price move.');
 const a=before.contracts.filter(c=>c.symbol===symbol).sort((x,y)=>x.expiry.localeCompare(y.expiry))[0],b=after.contracts.find(c=>c.key===a.key);
 return {...signal,label:'OI ACCUMULATION RANGE',direction:signal.priceChange>0?'bullish':'bearish',low:Math.min(a.price,b.price),high:Math.max(a.price,b.price),method:'Near-month endpoint price range while matching-contract aggregate OI increased; not an observed traded-volume zone or structural order block.'};
}
