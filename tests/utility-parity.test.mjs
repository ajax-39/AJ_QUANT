import test from 'node:test';
import assert from 'node:assert/strict';
import {exchangeSession,marketSession,candleInSession} from '../public/assets/exchange-calendar.js';
import {createRankTracker} from '../public/assets/rank-movement.js';
import {displayedOrderBlocks} from '../public/assets/order-block-display.js';
import {adjustedDailyHistory,splitAlignedPreviousClose} from '../server/corporate-actions.mjs';
import {MarketService} from '../server/market-service.mjs';
import {normalizeYahooStock} from '../server/yahoo.mjs';
import {rankSectors,summarizeSectors} from '../public/assets/sector-summary.js';
const at=s=>Date.parse(s+'+05:30');
test('exchange holidays, weekend exceptions and session boundaries use one calendar',()=>{
 assert.equal(marketSession(at('2026-11-24T10:00:00')).state,'holiday');
 assert.equal(marketSession(at('2026-11-08T14:30:00')).marketHours,true);
 assert.equal(marketSession(at('2026-02-01T10:00:00')).marketHours,true);
 assert.equal(candleInSession(at('2026-11-08T14:19:00')),false);
 assert.equal(candleInSession(at('2026-11-08T15:29:00')),true);
 assert.equal(candleInSession(at('2026-11-08T15:30:00')),false);
 assert.equal(exchangeSession('2027-01-04').verified,false);
});
const stock=(symbol,rank,minute=0,direction='bullish')=>({symbol,rank,direction,sessionDate:'2026-11-27',bars:[{time:at('2026-11-27T09:15:00')+minute*60000}]});
test('rank changes compare minute baselines, detect top-ten entry and reset per session',()=>{
 const tracker=createRankTracker();tracker.update([stock('A',12),stock('B',1)]);
 const same=tracker.update([stock('A',11)]);assert.equal(same[0].rankChange,null);
 const next=tracker.update([stock('A',9,1),stock('B',2,1)]);assert.equal(next[0].rankChange,2);assert.equal(next[0].enteredTopTen,true);
 const partial=tracker.update([stock('A',8,1)]);assert.equal(partial[0].rankChange,3);
 const fresh=tracker.update([{...stock('A',1,2),sessionDate:'2026-11-30'}]);assert.equal(fresh[0].rankChange,null);assert.equal(fresh[0].enteredTopTen,false);
});
test('chart history includes all setups and freezes their risk/target levels at confirmation',()=>{
 const bars=Array.from({length:130},(_,i)=>({time:i*60000,open:100,high:102+i/10,low:99,close:101,volume:100}));
 const zones=Array.from({length:20},(_,i)=>({time:i*300000,confirmedTime:(i+1)*300000,formedTime:i*300000,low:99,high:100,direction:'bullish',nextTime:(i+2)*300000}));
 const shown=displayedOrderBlocks({bars,zones,zone:zones.at(-1)});assert.equal(shown.length,20);assert(shown.every(z=>z.levels.stop<z.low&&z.levels.target2>z.levels.target1));
 const extended=displayedOrderBlocks({bars:[...bars,{time:130*60000,open:100,high:900,low:90,close:500,volume:100}],zones,zone:zones.at(-1)});assert.deepEqual(shown[0].levels,extended[0].levels);
});
test('daily OHLC adjustment removes split/dividend scale differences without double-splitting',()=>{
 const rows=[{time:60000,open:200,high:210,low:190,close:200}];
 const chart={timestamp:[60],indicators:{quote:[{close:[200]}],adjclose:[{adjclose:[100]}]}};
 assert.equal(adjustedDailyHistory(chart,rows,()=> '2026-01-01').bars[0].high,105);
 const previous={time:at('2026-11-26T15:29:00'),close:200},event={date:at('2026-11-27T09:15:00')/1000,numerator:2,denominator:1};
 const daily={timestamp:[previous.time/1000],indicators:{quote:[{close:[100]}]},events:{splits:{one:event}}};
 const dateOf=t=>new Date(t+19800000).toISOString().slice(0,10);
 assert.equal(splitAlignedPreviousClose(previous,'2026-11-27',{},daily,dateOf),100);
 assert.equal(splitAlignedPreviousClose({...previous,close:100},'2026-11-27',{},daily,dateOf),100);
 const rawDaily={...daily,indicators:{quote:[{close:[200]}],adjclose:[{adjclose:[100]}]}};
 assert.equal(splitAlignedPreviousClose(previous,'2026-11-27',{},rawDaily,dateOf),100);
});
test('provider scans align to minute boundaries, retain rate-limit pacing and report candle freshness',async()=>{
 let now=at('2026-11-27T10:00:20');
 const service=new MarketService({universe:[],paceMs:0,now:()=>now});await service.refresh();
 assert.equal(service.status().nextRefreshAt,at('2026-11-27T10:01:03'));
 service.stocks.set('A',{symbol:'A',sessionDate:'2026-11-27',bars:[{time:at('2026-11-27T10:00:00')}]});
 service.stocks.set('B',{symbol:'B',sessionDate:'2026-11-27',bars:[{time:at('2026-11-27T09:55:00')}]});
 const f=service.status().freshness;assert.equal(f.fresh,1);assert.equal(f.loaded,2);assert.equal(f.synchronized,false);assert.equal(f.lagSeconds,20);
 now=at('2026-11-27T10:01:04');await service.refresh();assert.equal(service.status().nextRefreshAt,at('2026-11-27T10:02:03'));
});
test('the first opening candle and special-session candles are usable without waiting for candle two',()=>{
 const time=at('2026-11-08T14:20:00')/1000;
 const chart={timestamp:[time],meta:{previousClose:99},indicators:{quote:[{open:[100],high:[102],low:[99],close:[101],volume:[100]}]}};
 const s=normalizeYahooStock(['A','A','IT'],chart);assert.equal(s.bars.length,1);assert.equal(s.calendarSession.kind,'special');assert.equal(s.calendarSession.open,860);
});
test('sector strength ranking is separate from return ranking and does not change breadth direction',()=>{
 const sectors=summarizeSectors([{symbol:'A',sector:'ONE',change:3,directionalStrength:.2},{symbol:'B',sector:'TWO',change:1,directionalStrength:2}]);
 assert.equal(sectors[0].name,'ONE');assert.equal(rankSectors(sectors,'strength')[0].name,'TWO');assert.equal(sectors[0].direction,'UP');
});
