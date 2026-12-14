import test from 'node:test';import assert from 'node:assert/strict';
import {parseCandles,normalizeYahooStock,fetchYahooChart,regularMarketHours,YahooDataError} from '../server/yahoo.mjs';
import {MarketService} from '../server/market-service.mjs';
import {completedStructureBars,analyzeStock} from '../public/assets/engine.js';

const at=s=>Date.parse(s)/1000;
function chart(rows,meta={}){return {meta:{symbol:'SBIN.NS',currency:'INR',...meta},timestamp:rows.map(r=>r[0]),indicators:{quote:[{open:rows.map(r=>r[1]),high:rows.map(r=>r[2]),low:rows.map(r=>r[3]),close:rows.map(r=>r[4]),volume:rows.map(r=>r[5]??100)}]}};}
const intraday=chart([[at('2026-11-26T15:29:00+05:30'),98,100,97,99],[at('2026-11-27T09:15:00+05:30'),100,102,99,101],[at('2026-11-27T09:16:00+05:30'),101,103,100,102],[at('2026-11-27T16:00:00+05:30'),102,103,101,102]]);
const daily=chart([[at('2026-11-25T09:15:00+05:30'),97,101,96,100],[at('2026-11-26T09:15:00+05:30'),99,102,98,99],[at('2026-11-27T09:15:00+05:30'),100,110,90,102]]);
test('Yahoo normalizer selects one latest regular IST session and its actual previous close',()=>{
  const s=normalizeYahooStock(['SBIN','State Bank','BANK'],intraday,daily,12345);assert.equal(s.sessionDate,'2026-11-27');assert.equal(s.bars.length,2);assert.equal(s.previousClose,99);assert.equal(s.averageDailyMove,4.5);assert.equal(s.baselineSessions,2);assert.equal(s.source,'yahoo');assert.equal(s.eventRisk,null);assert.equal(s.fetchedAt,12345);
});
test('Yahoo null and malformed candles are excluded rather than converted to zero prices',()=>{
  const c=chart([[at('2026-11-27T09:15:00+05:30'),100,102,99,101],[at('2026-11-27T09:16:00+05:30'),null,103,100,102],[at('2026-11-27T09:17:00+05:30'),100,98,102,101]]);assert.equal(parseCandles(c).length,1);
});
test('OHLC daily range baseline excludes the current unfinished session',()=>{const s=normalizeYahooStock(['SBIN','State Bank','BANK'],intraday,daily);assert.equal(s.averageDailyMove,4.5);assert.notEqual(s.averageDailyMove,(5+4+20)/3);});
test('split-adjusted daily history cannot fabricate a 100% daily stock move',()=>{
  const adjusted=chart([[at('2026-11-26T09:15:00+05:30'),49.5,51,49,49.5],[at('2026-11-27T09:15:00+05:30'),50,51.5,49.5,51]]);
  const s=normalizeYahooStock(['SBIN','State Bank','BANK'],intraday,adjusted);assert.equal(s.previousClose,99);assert.equal(s.dailyScaleFactor,2);assert.equal(s.averageDailyMove,4);assert.ok((s.bars.at(-1).close/s.previousClose-1)*100<4);assert.equal(s.qualityWarnings.length,1);
});
test('regular market-hours test uses IST and excludes weekends',()=>{assert.equal(regularMarketHours(Date.parse('2026-11-27T10:00:00+05:30')),true);assert.equal(regularMarketHours(Date.parse('2026-11-28T10:00:00+05:30')),false);assert.equal(regularMarketHours(Date.parse('2026-11-27T16:00:00+05:30')),false);});
test('HTTP 429 is surfaced and not retried by the Yahoo connector',async()=>{let calls=0;await assert.rejects(fetchYahooChart('SBIN.NS',{fetchImpl:async()=>{calls++;return {ok:false,status:429};}}),e=>e.status===429);assert.equal(calls,1);});
test('market service preserves last known candles on failure and enforces cooldown',async()=>{
  let now=Date.parse('2026-11-27T16:00:00+05:30'),fail=false,calls=0;
  const service=new MarketService({universe:[['SBIN','State Bank','BANK']],paceMs:0,now:()=>now,chartFetcher:async(_symbol,{interval})=>{calls++;if(fail)throw new YahooDataError('Rate limit',429);return interval==='1d'?daily:intraday;}});
  await service.refresh();const original=service.snapshot().stocks[0];assert.equal(original.source,'yahoo');now+=100000;fail=true;await service.refresh();const after=service.snapshot().stocks[0];assert.deepEqual(after.bars,original.bars);assert.equal(after.fetchedAt,original.fetchedAt);assert.match(after.refreshError,/Rate limit/);const count=calls;await service.refresh();assert.equal(calls,count);assert.ok(service.status().cooldownUntil>now);
});
test('market snapshot does not mix old-session stocks into a newer session',()=>{const service=new MarketService({universe:[]});service.stocks.set('A',{symbol:'A',sessionDate:'2026-11-26'});service.stocks.set('B',{symbol:'B',sessionDate:'2026-11-27'});assert.deepEqual(service.snapshot().stocks.map(s=>s.symbol),['B']);});
test('order-block structure consumes completed five-minute bars only',()=>{
  const start=Date.parse('2026-11-27T09:15:00+05:30');const bars=Array.from({length:13},(_,i)=>({time:start+i*60000,open:100+i,high:102+i,low:99+i,close:101+i,volume:100}));
  assert.equal(completedStructureBars(bars).length,2);assert.equal(completedStructureBars(bars.slice(0,10)).length,2);assert.equal(completedStructureBars(bars.slice(0,9)).length,1);
  const s=analyzeStock({symbol:'TEST',bars,previousClose:99,averageDailyMove:10});assert.equal(s.directionalStrength,1.3);assert.equal(s.structureBars.length,2);
});
