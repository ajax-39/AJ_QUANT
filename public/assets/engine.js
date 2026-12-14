import {ORDER_BLOCK_RULES} from './order-block-method.js';
import {istDate} from './exchange-calendar.js';
import {calculateConviction} from './conviction.js';
// Independent, transparent analytics. These are not OrderBlock's private formulas.
export const sum = a => a.reduce((s,x)=>s+x,0);
export const mean = a => a.length ? sum(a)/a.length : 0;
export const clamp = (n,a,b) => Math.min(b,Math.max(a,n));
export function aggregateBars(bars,minutes=1){
  if(minutes===1)return bars;
  const groups=new Map();
  const anchor=bars[0]?.time||0;
  for(const bar of bars){const key=Math.floor((bar.time-anchor)/(minutes*60000));const group=groups.get(key);if(group){group.high=Math.max(group.high,bar.high);group.low=Math.min(group.low,bar.low);group.close=bar.close;group.volume+=bar.volume;}else groups.set(key,{...bar});}
  return [...groups.values()];
}
export function vwapSeries(bars){let pv=0,v=0;return bars.map(b=>{pv+=(b.high+b.low+b.close)/3*b.volume;v+=b.volume;return v?pv/v:b.close;});}
export function calculateATR(bars,period=14){
  if(!bars.length)return 0;
  return mean(bars.slice(-period).map((b,i)=>{const previous=bars[bars.length-Math.min(period,bars.length)+i-1]?.close??b.open;return Math.max(b.high-b.low,Math.abs(b.high-previous),Math.abs(b.low-previous));}));
}
export function findOrderBlocks(bars){
  const zones=[];
  for(let i=ORDER_BLOCK_RULES.structureBars;i<bars.length;i++){
    const b=bars[i], prior=bars.slice(Math.max(0,i-ORDER_BLOCK_RULES.structureBars),i);
    const high=Math.max(...prior.map(x=>x.high)),low=Math.min(...prior.map(x=>x.low));
    const volumeBase=mean(prior.map(x=>x.volume));
    const direction=b.close>high&&b.close>b.open?'bullish':b.close<low&&b.close<b.open?'bearish':null;
    if(!direction||!(volumeBase>0)||!Number.isFinite(b.volume)||b.volume<volumeBase*ORDER_BLOCK_RULES.minimumVolumeMultiple)continue;
    for(let j=i-1;j>=Math.max(0,i-ORDER_BLOCK_RULES.originBars);j--){
      const c=bars[j];
      if(direction==='bullish'?c.close<c.open:c.close>c.open){
        if(zones.some(z=>z.index===j&&z.direction===direction))break;
        zones.push({index:j,formedAt:i,formedTime:b.time,confirmedTime:b.time+300000,time:c.time,low:c.low,high:c.high,direction,active:true,invalidatedAt:null,invalidatedTime:null,structureLevel:direction==='bullish'?high:low,confirmationClose:b.close,confirmationVolume:b.volume,priorMeanVolume:volumeBase,volumeMultiple:volumeBase?b.volume/volumeBase:null});break;
      }
    }
  }
  for(const z of zones){for(let i=z.formedAt+1;i<bars.length;i++){if(z.direction==='bullish'?bars[i].close<z.low:bars[i].close>z.high){z.active=false;z.invalidatedAt=i;z.invalidatedTime=bars[i].time+300000;break;}}}
  for(let i=0;i<zones.length;i++)zones[i].nextTime=zones.slice(i+1).find(z=>z.direction===zones[i].direction)?.confirmedTime??null;
  return zones;
}
export function completedStructureBars(bars){
  if(!bars.length)return [];
  const lastMinuteEnd=bars.at(-1).time+60000;
  return aggregateBars(bars,5).filter(b=>b.time+5*60000<=lastMinuteEnd);
}
export function setupLevels(bars,zone){
 if(!zone)return {zoneLevel:null,stop:null,target1:null,target2:null,rr:0};
 const confirmed=zone.confirmedTime??(zone.formedTime??zone.time)+300000;
 const known=bars.filter(b=>b.time+60000<=confirmed),structure=completedStructureBars(known);
 const atr=calculateATR(structure)||calculateATR(known)||Math.max(zone.high-zone.low,.01);
 const bull=zone.direction==='bullish',zoneLevel=bull?zone.high:zone.low,stop=bull?zone.low-atr*.15:zone.high+atr*.15,risk=Math.abs(zoneLevel-stop),extrema=known.slice(-70);
 const extreme=extrema.length?(bull?Math.max(...extrema.map(b=>b.high)):Math.min(...extrema.map(b=>b.low))):zoneLevel;
 const target1=bull?Math.max(extreme,zoneLevel+risk*2):Math.min(extreme,zoneLevel-risk*2),target2=target1+(bull?1:-1)*risk*1.5;
 return {zoneLevel,stop,target1,target2,rr:risk?Math.abs(target2-zoneLevel)/risk:0};
}
function pivotLevels(bars){
  const levels=[];
  for(let i=2;i<bars.length-2;i++){
    const b=bars[i],neighbors=[...bars.slice(i-2,i),...bars.slice(i+1,i+3)];
    if(neighbors.every(n=>b.low<n.low)&&!bars.slice(i+3).some(n=>n.close<b.low))levels.push({price:b.low,time:b.time,type:'support'});
    if(neighbors.every(n=>b.high>n.high)&&!bars.slice(i+3).some(n=>n.close>b.high))levels.push({price:b.high,time:b.time,type:'resistance'});
  }
  return levels;
}
export function analyzeStock(stock,end=Infinity){
  const bars=stock.bars.slice(0,end);
  if(!bars.length)return null;
  const first=bars[0],last=bars.at(-1), previousClose=stock.previousClose||first.open;
  const change=(last.close/previousClose-1)*100;
  const analysisOpen=Number.isFinite(stock.analysisBaseline)?stock.analysisBaseline:first.open;
  const net=last.close-analysisOpen;
  const direction=net>=0?'bullish':'bearish';
  const window=bars.slice(-45);
  const distance=sum(window.slice(1).map((b,i)=>Math.abs(b.close-window[i].close)));
  const efficiency=distance?Math.abs(window.at(-1).close-window[0].close)/distance:0;
  const vwap=vwapSeries(bars).at(-1);
  const atr=calculateATR(bars);
  const relativeVolume=mean(bars.slice(-10).map(b=>b.volume))/(mean(bars.map(b=>b.volume))||1);
  const alignment=direction==='bullish'?last.close>=vwap:last.close<=vwap;
  const normalizedMove=Math.abs(net)/(Math.max(atr,previousClose*.001)||last.close*.005);

  const positiveExcursion=Math.max(...bars.map(b=>b.high))-analysisOpen;
  const negativeExcursion=analysisOpen-Math.min(...bars.map(b=>b.low));
  const hasBaseline=Number.isFinite(stock.averageDailyMove)&&stock.averageDailyMove>0;
  const directionalStrength=hasBaseline?net/stock.averageDailyMove:null;
  const choppy=hasBaseline?Math.max(positiveExcursion,negativeExcursion)<=2*Math.max(.000001,Math.min(positiveExcursion,negativeExcursion)):efficiency<.18 || Math.abs(net)<atr*.7;
  const conviction=calculateConviction({efficiency,normalizedMove,alignment,relativeVolume,choppy,volumeAvailable:bars.some(b=>b.volume>0)}),{strength,score}=conviction;
  const structureBars=completedStructureBars(bars);
  const zones=findOrderBlocks(structureBars);
  const zone=zones.filter(z=>z.direction===direction&&z.active).at(-1)||null;
  const {zoneLevel,stop,target1,target2,rr}=setupLevels(bars,zone);
  const pivots=pivotLevels(structureBars);
  if(zone){pivots.push({price:first.open,time:first.time,type:direction==='bullish'?'support':'resistance'});if(direction==='bullish'&&previousClose<first.open||direction==='bearish'&&previousClose>first.open)pivots.push({price:previousClose,time:first.time,type:direction==='bullish'?'support':'resistance'});}
  const ladder=pivots.filter(l=>zone&&(direction==='bullish'?l.type==='support'&&l.price<stop:l.type==='resistance'&&l.price>stop)).sort((a,b)=>direction==='bullish'?b.price-a.price:a.price-b.price).filter((l,i,a)=>i===0||Math.abs(l.price-a[i-1].price)>atr*.2).slice(0,3).map((l,i)=>({...l,label:(direction==='bullish'?'S':'R')+(i+2)}));
  return {...stock,bars,price:last.close,change,changeValue:last.close-previousClose,direction,score,strength,conviction,efficiency,relativeVolume,vwap,atr,structureBars,zones,zone,zoneLevel,stop,target1,target2,rr,ladder,directionalStrength,volume:sum(bars.map(b=>b.volume)),high:Math.max(...bars.map(b=>b.high)),low:Math.min(...bars.map(b=>b.low)),choppy,rank:0,pick:false,percentile:0};
}
export function rankStocks(stocks,end=Infinity){
  const analyzed=stocks.map(s=>analyzeStock(s,end)).filter(Boolean);
  return rankAnalyzedStocks(analyzed);
}
export function rankAnalyzedStocks(analyzed){
  for(const stock of analyzed){stock.rank=0;stock.pick=false;stock.leader=false;stock.leaderRank=0;}
  for(const direction of ['bullish','bearish']){
    const sorted=analyzed.filter(s=>s.direction===direction&&!s.choppy&&s.analysis?.available!==false).sort((a,b)=>a.directionalStrength!=null&&b.directionalStrength!=null?Math.abs(b.directionalStrength)-Math.abs(a.directionalStrength):b.score-a.score||b.strength-a.strength);
    const remaining=analyzed.filter(s=>s.direction===direction&&s.analysis?.available!==false&&s.choppy).sort((a,b)=>Math.abs(b.directionalStrength??0)-Math.abs(a.directionalStrength??0)||b.score-a.score||a.symbol.localeCompare(b.symbol));
    [...sorted,...remaining].slice(0,3).forEach((stock,index)=>{stock.leader=true;stock.leaderRank=index+1;});
    const sectors=new Map();let picks=0;
    sorted.forEach((s,i)=>{s.rank=i+1;if(picks<3&&!s.eventRisk&&s.zone&&(sectors.get(s.sector)||0)<2){s.pick=true;picks++;sectors.set(s.sector,(sectors.get(s.sector)||0)+1);}});
  }
  const percentileOrder=[...analyzed].sort((a,b)=>(a.directionalStrength??a.strength*(a.direction==='bullish'?1:-1))-(b.directionalStrength??b.strength*(b.direction==='bullish'?1:-1)));
  percentileOrder.forEach((s,i)=>s.percentile=percentileOrder.length>1?i/(percentileOrder.length-1)*100:50);
  return analyzed;
}
export function sectorStats(stocks){
  const groups=new Map();for(const s of stocks){if(!groups.has(s.sector))groups.set(s.sector,[]);groups.get(s.sector).push(s);}
  return [...groups].map(([name,list])=>({name,change:mean(list.map(s=>s.change)),strength:mean(list.map(s=>s.strength*(s.direction==='bullish'?1:-1))),bullish:list.filter(s=>s.direction==='bullish').length,bearish:list.filter(s=>s.direction==='bearish').length,count:list.length})).sort((a,b)=>b.change-a.change);
}
export function sizePosition({capital,riskPercent,entry,stop,target}){
  const valid=[capital,riskPercent,entry,stop,target].every(n=>Number.isFinite(n)&&n>0);
  if(!valid||entry===stop||riskPercent>100)return {valid:false,error:'Enter positive prices, capital and risk. Entry and stop must differ.'};
  if((entry-stop)*(target-entry)<=0)return {valid:false,error:'Target and stop must be on opposite sides of the entry.'};
  const riskPerShare=Math.abs(entry-stop),budget=capital*riskPercent/100;
  const quantity=Math.floor(Math.min(budget/riskPerShare,capital/entry));
  return {valid:true,quantity,riskPerShare,risk:quantity*riskPerShare,reward:quantity*Math.abs(target-entry),rr:Math.abs(target-entry)/riskPerShare,budget,capitalUsed:quantity*entry};
}
export function tradePnL(trade){if(trade.exit==null||trade.exit==='')return null;return (Number(trade.exit)-Number(trade.entry))*Number(trade.quantity)*(trade.side==='short'?-1:1);}
export function parseCSV(text){
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(c===','&&!quoted){row.push(field.trim());field='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field.trim());if(row.some(Boolean))rows.push(row);row=[];field='';}else field+=c;}
  if(quoted)throw new Error('CSV has an unclosed quoted field.');row.push(field.trim());if(row.some(Boolean))rows.push(row);
  if(rows.length<2)throw new Error('CSV needs a header and at least one data row.');
  const headers=rows.shift().map(h=>h.toLowerCase().replace(/^\uFEFF/,''));
  return rows.map((r,i)=>{if(r.length!==headers.length)throw new Error(`CSV row ${i+2} has ${r.length} columns; expected ${headers.length}.`);return Object.fromEntries(headers.map((h,j)=>[h,r[j]]));});
}
export function importMarketData(text,filename='data.json'){
  if(text.length>15*1024*1024)throw new Error('File is too large. Import at most 15 MB at a time.');
  let parsed;
  try{parsed=filename.toLowerCase().endsWith('.csv')?parseCSV(text):JSON.parse(text);}catch(e){throw new Error(`Cannot read file: ${e.message}`);}
  let items;
  if(Array.isArray(parsed?.stocks))items=parsed.stocks;
  else if(parsed?.symbol&&Array.isArray(parsed.bars))items=[parsed];
  else if(Array.isArray(parsed)&&parsed[0]?.bars)items=parsed;
  else if(Array.isArray(parsed)){
    const groups=new Map();for(const row of parsed){const symbol=String(row.symbol||'').trim().toUpperCase();if(!symbol)throw new Error('Every row needs a symbol.');if(!groups.has(symbol))groups.set(symbol,{symbol,name:row.name||symbol,sector:row.sector||'OTHER',previousClose:row.previousClose||row.previous_close,bars:[]});groups.get(symbol).bars.push(row);}items=[...groups.values()];
  }else throw new Error('Expected {stocks:[...]}, a stock with bars, or OHLC rows.');
  if(!items.length||items.length>1000)throw new Error('Import between 1 and 1,000 symbols.');
  const symbols=new Set();
  const imported=items.map(item=>{
    const symbol=String(item.symbol||'').trim().toUpperCase();if(!/^[A-Z0-9&._-]{1,30}$/.test(symbol))throw new Error('Invalid or missing stock symbol.');if(symbols.has(symbol))throw new Error(`Duplicate symbol: ${symbol}.`);symbols.add(symbol);
    if(!Array.isArray(item.bars)||item.bars.length<15||item.bars.length>10000)throw new Error(`${symbol}: provide between 15 and 10,000 candles.`);
    const seen=new Set();
    const bars=item.bars.map((b,i)=>{
      const raw=b.time??b.timestamp??b.datetime??b.date;
      if(typeof raw==='string'&&Number.isNaN(Number(raw))&&!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/i.test(raw))throw new Error(`${symbol}: ISO timestamps need an explicit timezone (Z or +05:30).`);
      let time=typeof raw==='number'?raw:!Number.isNaN(Number(raw))&&String(raw).trim()?Number(raw):Date.parse(raw);
      if(time>0&&time<1e12)time*=1000;
      const bar={time,open:Number(b.open),high:Number(b.high),low:Number(b.low),close:Number(b.close),volume:Number(b.volume??0)};
      if(!Object.values(bar).every(Number.isFinite)||bar.time<=0||bar.low<=0||bar.high<bar.low||bar.open<bar.low||bar.open>bar.high||bar.close<bar.low||bar.close>bar.high||bar.volume<0)throw new Error(`${symbol}: invalid OHLC or timestamp at candle ${i+1}.`);
      if(seen.has(time))throw new Error(`${symbol}: duplicate candle timestamp at row ${i+1}.`);seen.add(time);return bar;
    }).sort((a,b)=>a.time-b.time);
    const previousClose=Number(item.previousClose??item.previous_close??bars[0].open);
    if(!Number.isFinite(previousClose)||previousClose<=0)throw new Error(`${symbol}: previousClose must be positive.`);
    return {symbol,name:String(item.name||symbol).slice(0,100),sector:String(item.sector||'OTHER').toUpperCase().slice(0,35),previousClose,...(typeof item.eventRisk==='boolean'?{eventRisk:item.eventRisk}:{}),bars};
  });
  const sessionDates=new Set(imported.flatMap(s=>s.bars.map(b=>istDate(b.time))));
  if(sessionDates.size>1)throw new Error('Import one trading session at a time. All candles must be on the same date in Asia/Kolkata.');
  return imported;
}
