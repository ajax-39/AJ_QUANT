import {candleInSession,marketSession,exchangeSession,istDate} from '../public/assets/exchange-calendar.js';
import {adjustedDailyHistory,splitAlignedPreviousClose} from './corporate-actions.mjs';
export const sessionDate=istDate;
const finite=n=>typeof n==='number'&&Number.isFinite(n);
export class YahooDataError extends Error{constructor(message,status=502){super(message);this.name='YahooDataError';this.status=status;}}
export async function fetchYahooChart(symbol,{interval='1m',range='5d',fetchImpl=fetch}={}){
  if(symbol!=='^NSEI'&&!/^[A-Z0-9&._-]{1,35}$/.test(symbol))throw new YahooDataError('Invalid Yahoo symbol',400);
  const url=new URL('https://query1.finance.yahoo.com/v8/finance/chart/'+encodeURIComponent(symbol));url.searchParams.set('interval',interval);url.searchParams.set('range',range);url.searchParams.set('includePrePost','false');url.searchParams.set('events','div,splits');
  const response=await fetchImpl(url,{headers:{'User-Agent':'Orderblock-Local/1.1 (personal market analysis)','Accept':'application/json'},signal:AbortSignal.timeout(20000)});
  if(!response.ok)throw new YahooDataError(response.status===429?'Yahoo Finance rate limit reached. Refresh is paused for 2 minutes.':`Yahoo Finance returned HTTP ${response.status} for ${symbol}.`,response.status);
  const data=await response.json();const chart=data.chart?.result?.[0];
  if(data.chart?.error||!chart)throw new YahooDataError(data.chart?.error?.description||`No Yahoo candles for ${symbol}.`,404);
  return chart;
}
export function parseCandles(chart){
  const q=chart.indicators?.quote?.[0];if(!q||!Array.isArray(chart.timestamp))throw new YahooDataError('Yahoo returned an incomplete candle response.');
  const rows=new Map();
  chart.timestamp.forEach((timestamp,i)=>{const values=[timestamp,q.open?.[i],q.high?.[i],q.low?.[i],q.close?.[i]];if(!values.every(finite))return;const [seconds,open,high,low,close]=values;if(low<=0||high<low||open<low||open>high||close<low||close>high)return;const time=Math.floor(seconds/60)*60000;rows.set(time,{time,open,high,low,close,volume:finite(q.volume?.[i])&&q.volume[i]>=0?q.volume[i]:0});});
  return [...rows.values()].sort((a,b)=>a.time-b.time);
}
export function normalizeYahooStock(definition,intraday,daily=null,now=Date.now(),targetDate=null){
  const [symbol,name,sector]=definition;
  const all=parseCandles(intraday).filter(b=>candleInSession(b.time));
  if(!all.length)throw new YahooDataError(`No regular-session candles available for ${symbol}.`,404);
  const latestDate=sessionDate(all.at(-1).time),date=targetDate||latestDate,bars=all.filter(b=>sessionDate(b.time)===date);if(!bars.length)throw new YahooDataError('No candles for the requested session.',404);

  const dailyBars=daily?parseCandles(daily):[];
  const history=dailyBars.filter(b=>sessionDate(b.time)<date);
  const adjusted=adjustedDailyHistory(daily,dailyBars,sessionDate);
  const minutePrevious=all.filter(b=>sessionDate(b.time)<date).at(-1);
  const dailyCurrent=dailyBars.find(b=>sessionDate(b.time)===date);
  let dailyScaleFactor=1;const qualityWarnings=[];
  if(dailyCurrent){
    const ratio=bars.at(-1).close/dailyCurrent.close;
    if(Math.abs(ratio-1)>.02){
      const openingRatio=bars[0].open/dailyCurrent.open;
      if(Math.abs(openingRatio/ratio-1)<.02){dailyScaleFactor=ratio;qualityWarnings.push('Yahoo daily and minute prices have different adjustment scales; daily history was aligned to the minute-price scale.');}
      else{dailyScaleFactor=null;qualityWarnings.push('Daily and minute price scales disagree; the daily-range ranking baseline is unavailable.');}
    }
  }
  const meta=intraday.meta||{};
  const metaPrevious=date===latestDate?[meta.previousClose,meta.regularMarketPreviousClose].find(n=>finite(n)&&n>0):null;
  const sameSessionMeta=meta.regularMarketTime&&sessionDate(meta.regularMarketTime*1000)===date;
  const metaFromChange=sameSessionMeta&&finite(meta.regularMarketPrice)&&finite(meta.fulldayChange)?meta.regularMarketPrice-meta.fulldayChange:null;
  const previousClose=splitAlignedPreviousClose(minutePrevious,date,intraday,daily,sessionDate,dailyScaleFactor)??metaPrevious??(metaFromChange>0?metaFromChange:null)??(history.at(-1)&&dailyScaleFactor?history.at(-1).close*dailyScaleFactor:null)??bars[0].open;
  const cutoff=Date.parse(date+'T00:00:00+05:30')-50*86400000;
  const completed=adjusted.bars.filter(b=>sessionDate(b.time)<date&&b.time>=cutoff&&b.high>b.low);
  const adjustedCurrent=adjusted.bars.find(b=>sessionDate(b.time)===date);
  const adjustmentAnchor=adjustedCurrent?.adjustmentFactor??1;
  if(adjusted.excluded.length)qualityWarnings.push("Corporate-action sessions without adjustment factors excluded from ranking baseline: "+adjusted.excluded.join(", "));
  const averageDailyMove=completed.length&&dailyScaleFactor?completed.reduce((total,b)=>total+b.high-b.low,0)/completed.length*dailyScaleFactor/adjustmentAnchor:null;
  return {symbol,name,sector,previousClose,averageDailyMove,baselineSessions:completed.length,baselineMethod:averageDailyMove?'mean completed daily high-low over preceding 50 calendar days':null,dailyScaleFactor,qualityWarnings,normalizationVersion:3,calendarSession:exchangeSession(date),dailyAdjustment:adjusted.adjusted?'provider adjusted-close factors':'provider OHLC; action sessions without factors excluded',eventRisk:null,bars,source:'yahoo',yahooSymbol:meta.symbol||symbol+'.NS',currency:meta.currency||'INR',sessionDate:date,providerTimestamp:meta.regularMarketTime?meta.regularMarketTime*1000:null,fetchedAt:now,previousCloseSource:minutePrevious?'previous completed minute session':metaPrevious||metaFromChange?'Yahoo metadata':history.at(-1)&&dailyScaleFactor?'scale-aligned daily close':'session-open fallback'};
}
export function regularMarketHours(now=Date.now()){return marketSession(now).marketHours;}
