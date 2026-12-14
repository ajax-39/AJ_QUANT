import test from 'node:test';
import assert from 'node:assert/strict';
import {BoardService} from '../server/board-service.mjs';
import {hydrateChartStock} from '../public/assets/chart-data.js';
const start=Date.parse('2026-11-27T09:15:00+05:30');
const bars=Array.from({length:80},(_,i)=>({time:start+i*60000,open:100+i,high:102+i,low:99+i,close:101+i,volume:100+i}));
const stock={symbol:'ALPHA',name:'Alpha',sector:'IT',source:'fixture',sessionDate:'2026-11-27',previousClose:100,averageDailyMove:5,bars};
const initial={source:'fixture',stocks:[stock],revision:1,sessionDate:stock.sessionDate,status:{}};
test('evicted board references recover exact candles and scanner cutoffs in every analysis window',async()=>{
 for(const window of ['day','hour','15m']){
  const service=new BoardService({snapshot:()=>initial});const board=await service.board({window});
  for(let i=1;i<=4;i++)await service.board({window,asOf:bars.at(-1-i).time});
  assert.throws(()=>service.pinned(board.token));
  const recovered=await service.resolve(board.token,{window});
  assert.equal(recovered.recovered,true);assert.equal(recovered.options.asOf,bars.at(-1).time);
  const detail=await service.detail('ALPHA',recovered.options,recovered.snapshot,recovered.result);
  assert.deepEqual(detail.bars,bars);assert.equal(detail.chartKey,board.stocks[0].chartKey);
 }
});
test('restart recovery retains the original cutoff and does not add later candles',async()=>{
 const first=new BoardService({snapshot:()=>initial});const board=await first.board();
 const next={...initial,revision:2,stocks:[{...stock,bars:[...bars,{...bars.at(-1),time:bars.at(-1).time+60000,close:500,high:501}]}]};
 const restarted=new BoardService({snapshot:()=>next});const resolved=await restarted.resolve(board.token,{window:'day'});
 const detail=await restarted.detail('ALPHA',resolved.options,resolved.snapshot,resolved.result);
 assert.deepEqual(detail.bars,bars);assert.equal(detail.chartKey,board.stocks[0].chartKey);
 const legacy=await restarted.resolve([stock.sessionDate,1,'day',bars.at(-1).time,'live'].join('|'));
 assert.equal(legacy.options.asOf,bars.at(-1).time);
});
test('recorded recovery preserves its capture; unavailable sessions and provider changes are explicit',async()=>{
 const recording={index:2,capturedAt:1795770000000,asOf:bars.at(-1).time};const snapshot={...initial,recording};
 const board=await new BoardService({}).board({},snapshot);
 let requested;
 const service=new BoardService({recorder:{replay:async(date,index)=>{requested={date,index};return snapshot;}}});
 const recovered=await service.resolve(board.token);assert.deepEqual(requested,{date:stock.sessionDate,index:2});assert.equal(recovered.snapshot.recording.capturedAt,recording.capturedAt);
 const current=await new BoardService({snapshot:()=>initial}).board();
 const differentProvider=new BoardService({snapshot:()=>({...initial,source:'other'})});
 await assert.rejects(differentProvider.resolve(current.token),/different data provider/);
 const missing=new BoardService({snapshot:()=>({...initial,sessionDate:'2026-11-30'})});
 await assert.rejects(missing.resolve(current.token),/unavailable/);
 await assert.rejects(missing.resolve('not-a-board-reference'),{status:409});
});
test('chart hydration never overlays stale setup metrics onto corrected recovered candles',async t=>{
 const fresh={symbol:'ALPHA',chartKey:'corrected',boardToken:'new',price:150,score:90,zone:{low:140,high:145},bars,historyRecovered:true};
 t.mock.method(globalThis,'fetch',async()=>({ok:true,json:async()=>({stock:fresh})}));
 const stale={symbol:'ALPHA',chartKey:'stale-hydration-test',boardToken:'expired',historyState:'summary',price:100,score:20,zone:{low:90,high:95}};
 const actual=await hydrateChartStock(stale);assert.equal(actual.price,150);assert.equal(actual.score,90);assert.deepEqual(actual.zone,fresh.zone);assert.equal(actual.boardToken,'new');assert.deepEqual(actual.bars,bars);
});
