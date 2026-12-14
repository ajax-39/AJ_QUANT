import {latestTradingSession,sessionTimestamp} from './exchange-calendar.js';

export function stockFreshness(stock,status,now=status?.serverTime??Date.now()){
 if(!stock)return {state:'unavailable',label:'Unavailable',reason:'No usable candles.'};
 if(status?.session?.state==='sample')return {state:'sample',label:'Sample',reason:'Synthetic demonstration candles; not market data.'};
 if(status?.session?.state==='import')return {state:'historical',label:'Imported',reason:'User-imported candles; source freshness has not been independently verified.'};
 const last=stock.lastCandleAt??stock.bars?.at(-1)?.time;
 if(!Number.isFinite(last))return {state:'unavailable',label:'No candles',reason:'The provider has not supplied a usable candle.'};
 if(status?.session?.state==='recorded'||status?.session?.state==='historical')return {state:'historical',label:'Historical',reason:'Saved session data; not a live quote.',lastCandleAt:last};
 const session=latestTradingSession(now);
 if(stock.sessionDate!==session.date)return {state:'delayed',label:'Older session',reason:'Latest available candle belongs to '+stock.sessionDate+'. Expected '+session.date+'.',lastCandleAt:last};
 const expected=status?.marketHours?Math.floor(now/60000)*60000:session.closeAt-60000;
 const lagMinutes=Math.max(0,Math.floor((expected-last)/60000));
 if(stock.refreshError)return {state:'delayed',label:'Update failed',reason:stock.refreshError,lastCandleAt:last,lagMinutes};
 if(status?.marketHours&&now<sessionTimestamp(session.date,session.open)+120000)return {state:'fresh',label:'Opening',reason:'The session has just opened; first minute candles are arriving.',lastCandleAt:last,lagMinutes};
 if(lagMinutes>2)return {state:'delayed',label:lagMinutes+'m behind',reason:'Candle timestamp is '+lagMinutes+' minutes behind the expected session point.',lastCandleAt:last,lagMinutes};
 return {state:status?.marketHours?'fresh':'closed',label:status?.marketHours?'Fresh':'Last session',reason:status?.marketHours?'Latest available minute snapshot; not an exchange-live tick.':'Saved closing-session candle.',lastCandleAt:last,lagMinutes};
}
