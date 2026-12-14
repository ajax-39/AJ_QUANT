// Yahoo quote OHLC is usually split-adjusted already. adjclose/close adds
// dividend/other provider adjustments without applying split ratios twice.
export function adjustedDailyHistory(chart,rows,dateOf){
 const adj=chart?.indicators?.adjclose?.[0]?.adjclose||[],rawClose=chart?.indicators?.quote?.[0]?.close||[];
 const factors=new Map();
 for(let i=0;i<(chart?.timestamp?.length||0);i++){const factor=adj[i]/rawClose[i];if(Number.isFinite(factor)&&factor>0)factors.set(Math.floor(chart.timestamp[i]/60)*60000,factor);}
 const actionDates=new Set();
 for(const type of ['splits','dividends'])for(const event of Object.values(chart?.events?.[type]||{}))if(Number.isFinite(event.date))actionDates.add(dateOf(event.date*1000));
 const excluded=[];
 const bars=rows.filter(b=>{if(actionDates.has(dateOf(b.time))&&!factors.has(b.time)){excluded.push(dateOf(b.time));return false;}return true;}).map(b=>{const factor=factors.get(b.time)??1;return {...b,open:b.open*factor,high:b.high*factor,low:b.low*factor,close:b.close*factor,adjustmentFactor:factor};});
 return {bars,adjusted:factors.size>0,excluded,events:actionDates.size};
}
// Translate a prior minute close across a known split/bonus. Use matching daily
// price scale to distinguish an already adjusted minute history from raw prices.
export function splitAlignedPreviousClose(previous,currentDate,intraday,daily,dateOf,scale=1){
 if(!previous)return null;
 let factor=1;const seen=new Set();
 for(const event of Object.values({...daily?.events?.splits,...intraday?.events?.splits})){
  const date=dateOf(event.date*1000),ratio=Number(event.numerator)/Number(event.denominator);
  const key=date+':'+ratio;if(seen.has(key))continue;seen.add(key);
  if(date>dateOf(previous.time)&&date<=currentDate&&ratio>0&&Number.isFinite(ratio))factor/=ratio;
 }
 if(factor===1)return previous.close;
 const closes=daily?.indicators?.quote?.[0]?.close||[];
 const i=(daily?.timestamp||[]).findIndex(t=>dateOf(t*1000)===dateOf(previous.time));
 const adjusted=daily?.indicators?.adjclose?.[0]?.adjclose||[],current=(daily?.timestamp||[]).findIndex(t=>dateOf(t*1000)===currentDate),anchor=current>=0&&adjusted[current]>0&&closes[current]>0?adjusted[current]/closes[current]:1;
 const dailyPrevious=(adjusted[i]>0?adjusted[i]/anchor:closes[i])*(scale||1);
 if(Number.isFinite(dailyPrevious)&&Math.abs(previous.close/dailyPrevious-1)<.03)return previous.close;
 return previous.close*factor;
}
