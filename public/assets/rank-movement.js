import {istDate} from './exchange-calendar.js';
// Compare distinct minute snapshots; multiple partial scans in a minute share one baseline.
export function createRankTracker(){
 let date='',minute=null,current=new Map(),previous=new Map(),entries=new Map();
 return {update(stocks){
  if(!stocks.length)return stocks;
  const nextDate=stocks[0].sessionDate||istDate(stocks[0].bars[0].time);
  const nextMinute=Math.floor(Math.max(...stocks.map(s=>s.lastCandleAt??s.bars.at(-1).time))/60000);
  if(nextDate!==date){date=nextDate;minute=null;current.clear();previous.clear();entries.clear();}
  if(minute!==nextMinute){if(minute!==null)previous=new Map(current);minute=nextMinute;entries.clear();}
  const next=new Map();
  for(const s of stocks){const key=s.direction+':'+s.symbol,old=previous.get(key);s.previousRank=old??null;s.rankChange=s.rank&&old?old-s.rank:null;s.enteredTopTen=!!s.rank&&s.rank<=10&&previous.size>0&&(old==null||old>10);const entryKey=key+':'+minute;if(s.enteredTopTen&&!entries.has(entryKey))entries.set(entryKey,Date.now());s.rankEntryAt=s.enteredTopTen?entries.get(entryKey):null;if(s.rank)next.set(key,s.rank);}
  current=next;return stocks;
 },reset(){date='';minute=null;current.clear();previous.clear();entries.clear();}};
}
export function rankMovementText(stock){return stock.enteredTopTen?'NEW TOP 10':stock.rankChange>0?'↑ '+stock.rankChange:stock.rankChange<0?'↓ '+Math.abs(stock.rankChange):stock.rankChange===0?'—':'';}
