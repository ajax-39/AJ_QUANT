import {exchangeSession,istDate} from './exchange-calendar.js';
export const ANALYSIS_WINDOWS={day:null,hour:60,'15m':15};
export function selectAnalysisWindow(stock,window='day',cutoff=stock.bars.at(-1)?.time){
 if(!Object.hasOwn(ANALYSIS_WINDOWS,window))throw Error('Unknown analysis window.');
 const bars=stock.bars.filter(b=>b.time<=cutoff),last=bars.at(-1),minutes=ANALYSIS_WINDOWS[window];
 if(!last)return {available:false,reason:'No candles at the selected time.',window,cutoff,bars:[]};
 if(last.time!==cutoff)return {available:false,reason:'The last candle is not aligned with the selected end time.',window,cutoff,bars};
 if(!minutes){const calendar=stock.calendarSession||exchangeSession(istDate(bars[0].time)),expected=Date.parse(istDate(bars[0].time)+'T00:00:00+05:30')+calendar.open*60000;if(bars[0].time!==expected)return {available:false,window,start:expected,end:cutoff+60000,reason:'The actual session opening candle is missing; the Day baseline is unavailable.',bars};}
 if(!minutes)return {available:true,window,start:bars[0].time,end:cutoff+60000,baseline:bars[0].open,baselineLabel:'Session open',bars};
 const start=cutoff+60000-minutes*60000,baseline=bars.find(b=>b.time===start-60000)?.close,selected=bars.filter(b=>b.time>=start);
 if(!Number.isFinite(baseline)||selected.length!==minutes||selected.some((b,i)=>b.time!==start+i*60000))return {available:false,window,start,end:cutoff+60000,reason:'A prior closing baseline and every minute in the selected window are required.',bars:selected};
 return {available:true,window,start,end:cutoff+60000,baseline,baselineLabel:'Close immediately before window start',bars:selected};
}
export function relativeReturns(bars,{baseline,start,end}){
 if(!(baseline>0))return [];
 return [{time:start,value:0},...bars.filter(b=>b.time>=start&&b.time<end).map(b=>({time:b.time+60000,value:(b.close/baseline-1)*100}))];
}
export function flatCategory(stock,threshold=.1){
 if(!Number.isFinite(threshold)||threshold<0||threshold>5)throw Error('Flat threshold must be between 0 and 5 percent.');
 const move=stock.analysis?.available===false?null:stock.flowReturn??(stock.bars.at(-1).close/stock.bars[0].open-1)*100;
 return move==null?'unavailable':Math.abs(move)<=threshold?'flat':move>0?'up':'down';
}
export function distributionBands(stocks,threshold=.1){
 const counts={up:0,down:0,flat:0,unavailable:0,choppy:0};for(const stock of stocks){counts[flatCategory(stock,threshold)]++;if(stock.choppy)counts.choppy++;}
 return {...counts,total:stocks.length,threshold,baseline:'Selected flow window; choppy is counted independently'};
}
