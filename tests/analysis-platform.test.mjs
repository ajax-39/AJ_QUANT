import test from 'node:test';import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {SessionStore} from '../server/session-store.mjs';import {BoardService} from '../server/board-service.mjs';import {rankStocks} from '../public/assets/engine.js';
import {selectAnalysisWindow,distributionBands} from '../public/assets/analysis-options.js';import {YahooProvider,validateProviderStock} from '../server/provider-contract.mjs';import {providerRegistry} from '../server/provider-registry.mjs';
import {parseExchangeEod} from '../server/exchange-archive.mjs';
const start=Date.parse('2026-11-27T09:15:00+05:30'),bars=Array.from({length:80},(_,i)=>({time:start+i*60000,open:100+i,high:102+i,low:99+i,close:101+i,volume:100+i})),stock={symbol:'ALPHA',name:'Alpha',sector:'IT',previousClose:99,sessionDate:'2026-11-27',source:'yahoo',bars,averageDailyMove:5};
test('scanner windows use the immediately preceding close and reject missing timestamps',()=>{
 const r=selectAnalysisWindow(stock,'15m');assert.equal(r.bars.length,15);assert.equal(r.baseline,bars[64].close);assert.equal(r.start,bars[65].time);assert.equal(selectAnalysisWindow({...stock,bars:bars.filter((_,i)=>i!==70)},'15m').available,false);assert.equal(selectAnalysisWindow({...stock,bars:bars.slice(0,15)},'15m').available,false);assert.equal(selectAnalysisWindow({...stock,bars:bars.slice(1)},'day').available,false);assert.throws(()=>selectAnalysisWindow(stock,'bad'));
});
test('flat is separate from choppy and unmeasured rows have their own count',()=>{
 const counts=distributionBands([{...stock,flowReturn:0,choppy:false},{...stock,flowReturn:1,choppy:true},{...stock,flowReturn:-1},{...stock,analysis:{available:false}}]);assert.deepEqual([counts.flat,counts.choppy,counts.up,counts.down,counts.unavailable],[1,1,1,1,1]);
});
test('board worker preserves full-universe rankings and pinned detail returns exact one-minute candles',async()=>{
 const snapshot={stocks:[stock,{...stock,symbol:'BETA',sector:'BANK'}],revision:1,sessionDate:stock.sessionDate,status:{coverage:{eligible:2,available:2}}},service=new BoardService({snapshot:()=>snapshot});const board=await service.board(),expected=rankStocks(snapshot.stocks);assert.equal(board.stocks.length,2);for(const row of board.stocks){assert.equal(row.score,expected.find(s=>s.symbol===row.symbol).score);assert.equal(row.bars.length,row.leader?16:2);assert.equal(row.historyState,'summary');}const detail=await service.detail('ALPHA',{},service.pinned(board.token));assert.deepEqual(detail.bars,bars);assert.equal((await service.flow()).stocks.ALPHA.flow.closes.length,80);assert.throws(()=>service.pinned('expired'),/expired/);
});
test('session deltas replay corrections and membership removals exactly across restarts',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'orderbook-session-'));try{const store=new SessionStore(root),first={source:'yahoo',sessionDate:stock.sessionDate,revision:1,status:{coverage:{available:2}},stocks:[stock,{...stock,symbol:'BETA'}]};await store.record(first);assert.equal(await store.record(first),null);const next={...first,revision:2,stocks:[{...stock,bars:[...bars.slice(0,-1),{...bars.at(-1),close:bars.at(-1).close+.5}]}]};await store.record(next);assert.deepEqual((await store.replay(stock.sessionDate,0)).stocks,first.stocks);const restarted=new SessionStore(root);assert.deepEqual((await restarted.replay(stock.sessionDate)).stocks,next.stocks);const manifest=await store.manifest(stock.sessionDate);assert.equal(manifest.captures.length,2);const file=path.join(root,stock.sessionDate,manifest.captures[0].file),bytes=await readFile(file);await writeFile(file,bytes.subarray(0,20));await assert.rejects(store.replay(stock.sessionDate));assert.throws(()=>store.folder('../outside'));}finally{assert.equal(path.dirname(root),path.resolve(os.tmpdir()));assert.match(path.basename(root),/^orderbook-session-/);await rm(root,{recursive:true,force:true});}
});
test('board content identity ignores transport refreshes but invalidates corrected chart history and analysis windows',async()=>{
 const service=new BoardService({}),snapshot={stocks:[stock],revision:1,sessionDate:stock.sessionDate,status:{}};
 const first=await service.board({},snapshot),refreshed=await service.board({},{...snapshot,revision:2,stocks:[{...stock,fetchedAt:999999}]});
 assert.notEqual(first.token,refreshed.token);assert.equal(first.analysis.contentKey,refreshed.analysis.contentKey);assert.equal(first.stocks[0].chartKey,refreshed.stocks[0].chartKey);
 const corrected=await service.board({},{...snapshot,revision:3,stocks:[{...stock,bars:bars.map((b,i)=>i===5?{...b,volume:b.volume+1}:b)}]});
 assert.notEqual(first.analysis.contentKey,corrected.analysis.contentKey);assert.notEqual(first.stocks[0].chartKey,corrected.stocks[0].chartKey);
 const windowed=await service.board({window:'15m'},snapshot);assert.notEqual(first.analysis.contentKey,windowed.analysis.contentKey);
});
test('provider adapters reject symbol/currency mismatches and invalid canonical candles',()=>{
 const p=new YahooProvider({});assert.equal(p.mapSymbol('M&M'),'M&M.NS');assert.throws(()=>p.validateSymbol({meta:{symbol:'BETA.NS'}},'ALPHA.NS'));assert.throws(()=>p.validateSymbol({meta:{currency:'USD'}},'ALPHA.NS'));assert.throws(()=>validateProviderStock({...stock,bars:[{...bars[0],low:1000}]},['ALPHA']));const neo=providerRegistry().find(p=>p.id==='kotak-neo');assert.equal(neo.configured,false);assert.equal(neo.capabilities.openInterest,false);
});
test('exchange EOD import requires explicit units and does not masquerade as intraday data',()=>{
 const csv='TradDt,FinInstrmTp,TckrSymb,XpryDt,ClsPric,OpnIntrst,NewBrdLotQty\n2026-11-27,STF,ALPHA,2026-12-29,101,20,50';assert.throws(()=>parseExchangeEod(csv,{reference:'test'}),/unit/);const r=parseExchangeEod(csv,{oiUnit:'contracts',reference:'fixture.csv'});assert.equal(r.dataType,'eod');assert.equal(r.rows[0].oiUnderlying,1000);assert.match(r.label,/not live/);
});
