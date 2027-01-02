import {sessionDate,parseCandles} from './yahoo.mjs';
import {candleInSession} from '../public/assets/exchange-calendar.js';
export const yahooCapabilities=Object.freeze({id:'yahoo',name:'Yahoo Finance',instrument:'NSE cash-equity underlyings',capabilities:{stockCandles:true,historicalCandles:true,benchmarkCandles:true,futures:false,openInterest:false,optionChains:false,exchangeDepth:false},units:{time:'unix-ms',price:'INR',volume:'shares',openInterest:null},cadence:'Paced minute snapshots; exchange-live timing is not guaranteed',provenance:'Yahoo chart API; coverage and actual candle timestamps are reported separately'});
export class YahooProvider{
 constructor({fetchChart,normalize}){this.fetchChart=fetchChart;this.normalize=normalize;this.descriptor=yahooCapabilities;this.cacheVersion=3;}
 mapSymbol(symbol){if(!/^[A-Z0-9&._-]{1,35}$/.test(symbol))throw Error('Invalid NSE underlying symbol');return symbol+'.NS';}
 async fetchDailyHistory(symbol,{daily=null,now=Date.now()}={}){
  const hasFullYear=Array.isArray(daily?.chart?.timestamp)&&daily.chart.timestamp.length>=180&&(daily.rangeDays||0)>=365;
  if(!hasFullYear){
   const chart=await this.candles(symbol,{interval:'1d',range:'1y'});
   return {chart,bars:parseCandles(chart),fetchedAt:now,rangeDays:365};
  }
  if(now-(daily.fetchedAt||0)<=12*3600000){
   return {chart:daily.chart,bars:daily.bars||parseCandles(daily.chart),fetchedAt:daily.fetchedAt,rangeDays:365};
  }
  const recent=await this.candles(symbol,{interval:'1d',range:'5d'});
  const mergedMap=new Map();
  for(const b of parseCandles(daily.chart))mergedMap.set(sessionDate(b.time),b);
  for(const b of parseCandles(recent))mergedMap.set(sessionDate(b.time),b);
  const bars=[...mergedMap.values()].sort((a,b)=>a.time-b.time);
  return {chart:daily.chart,bars,fetchedAt:now,rangeDays:365};
 }
 async stock(definition,{daily,now=Date.now()}={}){
  const intraday=await this.candles(definition[0],{interval:'1m',range:'5d'});let warning=null;
  const hasFullYear=Array.isArray(daily?.chart?.timestamp)&&daily.chart.timestamp.length>=180&&(daily.rangeDays||0)>=365;
  if(!hasFullYear||now-(daily.fetchedAt||0)>12*3600000){try{daily=await this.fetchDailyHistory(definition[0],{daily,now});}catch(error){if(error.status===429)throw error;warning='Daily baseline unavailable: '+error.message;}}
  const stock=this.normalize(definition,intraday,daily?.chart,now);
  const history=[...new Set(parseCandles(intraday).filter(b=>candleInSession(b.time)).map(b=>sessionDate(b.time)))].filter(date=>date!==stock.sessionDate).map(date=>this.normalize(definition,intraday,daily?.chart,now,date));
  return {stock:{...stock,provenance:{provider:this.descriptor.id,instrument:'cash-equity',symbol:this.mapSymbol(definition[0]),price:'INR',volume:'shares',time:'unix-ms',openInterest:null,receivedAt:now}},history,daily,warning};
 }
 async fetchStockSession(definition,targetDate,{daily=null,now=Date.now()}={}){
  const daysAgo=Math.max(0,Math.floor((now-Date.parse(targetDate+'T09:15:00+05:30'))/86400000));
  const interval=daysAgo<=6?'1m':'5m';
  const range=daysAgo<=6?'7d':'60d';
  const intraday=await this.candles(definition[0],{interval,range});
  if(!daily||now-daily.fetchedAt>12*3600000){
   try{daily={chart:await this.candles(definition[0],{interval:'1d',range:'3mo'}),fetchedAt:now};}catch{}
  }
  const stock=this.normalize(definition,intraday,daily?.chart,now,targetDate);
  const dailyBars=daily?.chart?parseCandles(daily.chart).filter(b=>sessionDate(b.time)<targetDate):[];
  const prevDaily=dailyBars.at(-1)||null;
  const enriched={
   ...stock,
   pdh:prevDaily?.high??null,
   pdl:prevDaily?.low??null,
   interval,
   provenance:{provider:this.descriptor.id,instrument:'cash-equity',symbol:this.mapSymbol(definition[0]),price:'INR',volume:'shares',time:'unix-ms',openInterest:null,receivedAt:now},
  };
  return {stock:enriched,pdh:enriched.pdh,pdl:enriched.pdl,previousClose:enriched.previousClose,dailyCloses:dailyBars.map(b=>b.close)};
 }
 async candles(symbol,options){const mapped=this.mapSymbol(symbol),chart=await this.fetchChart(mapped,options);this.validateSymbol(chart,mapped);return chart;}
 validateSymbol(chart,expected){if(chart.meta?.symbol&&chart.meta.symbol!==expected)throw Error('Provider symbol mismatch: expected '+expected+', received '+chart.meta.symbol);if(chart.meta?.currency&&chart.meta.currency!=='INR')throw Error('Provider currency mismatch');}
}
export function providerDiagnostics(provider,{requested=0,available=0,failures=[],derivatives=null}={}){
 return {provider:provider.descriptor??provider,requested,available,failures,derivatives:derivatives??{available:false,reason:'This provider supplies no genuine futures or option-chain OI.',missingContracts:null,oiUnit:null,expiry:null},rateCapacity:{guaranteed:false,reason:'No published capacity guarantee is assumed; requests are paced and HTTP 429 triggers cooldown.'}};
}

export function validateProviderStock(stock,definition){
 if(stock?.currency&&stock.currency!=='INR')throw Error('Canonical stock prices must use INR');
 if(stock?.provenance?.volume&&stock.provenance.volume!=='shares')throw Error('Canonical equity volume must use shares');
 if(stock?.symbol!==definition[0]||!Array.isArray(stock.bars)||!stock.bars.length)throw Error('Provider returned the wrong symbol or no candles.');
 let last=-Infinity;
 for(const b of stock.bars){if(![b.time,b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||!Number.isSafeInteger(b.time)||b.time<1e12||b.time<=last||b.low<=0||b.high<b.low||b.open<b.low||b.open>b.high||b.close<b.low||b.close>b.high||b.volume<0)throw Error('Provider returned invalid candle values, units or timestamps.');last=b.time;}
 return stock;
}
