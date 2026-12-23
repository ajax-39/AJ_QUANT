import test from 'node:test';import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';import {mkdtemp,rm} from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {marketFetchPlan} from '../server/fetch-policy.mjs';import {MarketService} from '../server/market-service.mjs';import {startMarketScheduler} from '../server/market-scheduler.mjs';
import {marketPollDelay} from '../public/assets/refresh-policy.js';
import {nextPreopenRefresh} from '../public/assets/exchange-calendar.js';
import {HomeConfluenceTracker} from '../server/replay/home-confluence-tracker.mjs';
import {SnapshotRecorder} from '../server/replay/snapshot-recorder.mjs';
import {SnapshotAnalyzer} from '../server/replay/snapshot-analyzer.mjs';
import {EngineFilterScanner} from '../server/alerts/engine-filter-scanner.mjs';
import {BoardService} from '../server/board-service.mjs';
import {importMarketData} from '../public/assets/engine.js';
const at=value=>Date.parse(value+'+05:30');
const closed=()=>({available:2,sessionDate:'2026-11-27',coverage:{complete:true},latestFetchedAt:at('2026-11-27T15:35:00'),oldestFetchedAt:at('2026-11-27T15:35:00'),freshness:{latestCandleAt:at('2026-11-27T15:29:00')}});
test('imports accept absolute instants and reject both ISO and human-formatted timezone-free candle dates',()=>{const bars=Array.from({length:15},(_,i)=>({time:new Date(at('2026-11-27T09:15:00')+i*60000).toISOString(),open:100,high:101,low:99,close:100,volume:1}));assert.equal(importMarketData(JSON.stringify({stocks:[{symbol:'A',bars}]})).length,1);for(const time of ['2026-11-27T09:15:00','11/27/2026 09:15','Fri Nov 27 2026 09:15:00'])assert.throws(()=>importMarketData(JSON.stringify({stocks:[{symbol:'A',bars:bars.map((bar,i)=>i?bar:{...bar,time})}]})),/explicit timezone/);});
test('IST session boundaries, midnight, calendars, greetings and formatted times agree across hosting timezones',()=>{
 const code="import {marketSession,istDate,latestTradingSession,nextTradingOpen,formatISTTimestamp,istGreeting} from './public/assets/exchange-calendar.js';const points=['2026-11-26T18:29:59Z','2026-11-26T18:30:00Z','2026-11-27T03:44:59Z','2026-11-27T03:45:00Z','2026-11-27T09:59:59Z','2026-11-27T10:00:00Z','2026-11-08T08:50:00Z','2026-12-25T04:00:00Z'];console.log(JSON.stringify(points.map(raw=>{const t=Date.parse(raw);return {date:istDate(t),state:marketSession(t).state,latest:latestTradingSession(t).date,next:nextTradingOpen(t),text:formatISTTimestamp(t),greeting:istGreeting(t)}})));";
 const outputs=['UTC','Europe/Berlin','America/Los_Angeles','Asia/Tokyo','Asia/Kolkata'].map(TZ=>{const result=spawnSync(process.execPath,['--input-type=module','-e',code],{cwd:new URL('..',import.meta.url),env:{...process.env,TZ},encoding:'utf8'});assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);});
 for(const result of outputs)assert.deepEqual(result,outputs[0]);const rows=outputs[0];assert.equal(rows[0].date,'2026-11-26');assert.equal(rows[1].date,'2026-11-27');assert.equal(rows[2].state,'preopen');assert.equal(rows[3].state,'open');assert.equal(rows[4].state,'open');assert.equal(rows[5].state,'closed');assert.equal(rows[6].state,'open');assert.equal(rows[7].state,'holiday');assert.match(rows[3].text,/09:15 IST/);
});
test('complete closing data sleeps through weekends and wakes at the next IST opening',()=>{const plan=marketFetchPlan(closed(),at('2026-11-29T12:00:00'));assert.equal(plan.shouldFetch,false);assert.equal(plan.mode,'idle');assert.equal(plan.nextCheckAt,at('2026-11-30T09:15:03'));const opening=marketFetchPlan(closed(),at('2026-11-30T09:15:00'));assert.equal(opening.shouldFetch,false);assert.equal(opening.nextCheckAt,at('2026-11-30T09:15:03'));assert.equal(marketFetchPlan(closed(),at('2026-11-30T09:15:03')).shouldFetch,true);});
test('final scan waits for settlement and cannot confuse a forming closing candle with a completed closing fetch',()=>{const early={...closed(),oldestFetchedAt:at('2026-11-27T15:29:50'),latestFetchedAt:at('2026-11-27T15:32:00')};const waiting=marketFetchPlan(early,at('2026-11-27T15:30:05'));assert.equal(waiting.shouldFetch,false);assert.equal(waiting.nextCheckAt,at('2026-11-27T15:31:30'));assert.equal(marketFetchPlan(early,at('2026-11-27T15:31:30')).shouldFetch,true);});
test('closing recovery fetches a stock received shortly before the settlement gate instead of applying the live fifty-second cache shortcut',async()=>{const now=at('2026-11-27T15:31:30');let calls=0;const stock={symbol:'A',sessionDate:'2026-11-27',fetchedAt:now-10000,adapterVersion:1,bars:[{time:at('2026-11-27T15:29:00'),open:100,high:101,low:99,close:100,volume:1}]},service=new MarketService({universe:[['A','A','IT']],now:()=>now,paceMs:0,provider:{descriptor:{id:'fixture'},cacheVersion:1,async stock(){calls++;return {stock};}}});await service.ready;service.stocks.set('A',stock);await service.ensureFresh();assert.equal(calls,1);assert.equal(service.stocks.get('A').fetchedAt,now);});
test('off-hours retries are spaced, bounded and respect provider cooldown; hidden and closed pages poll slowly',()=>{const now=at('2026-11-27T16:00:00'),status={...closed(),failed:1},state={date:'2026-11-27',attempts:1,lastAttemptAt:now};assert.equal(marketFetchPlan(status,now+1000,state).nextCheckAt,now+15*60000);assert.equal(marketFetchPlan(status,now+16*60000,{...state,attempts:3}).mode,'recovery-paused');assert.equal(marketPollDelay({marketHours:false},now),60000);assert.equal(marketPollDelay({marketHours:true},now),5000);assert.equal(marketPollDelay({refreshing:true},now),2500);assert.equal(marketPollDelay({marketHours:true},now,true),60000);});
test('production service coalesces callers and retries only missing stocks off-hours, retaining retry budget across restarts',async()=>{const directory=await mkdtemp(path.join(os.tmpdir(),'orderblock-ist-'));let now=at('2026-11-27T16:00:00'),calls=[],missing=true;const provider={descriptor:{id:'fixture',name:'Fixture'},cacheVersion:1,async stock([symbol]){calls.push(symbol);if(symbol==='B'&&missing)throw Error('Provider unavailable');return {stock:{symbol,sessionDate:'2026-11-27',fetchedAt:now,bars:[{time:at('2026-11-27T15:29:00'),open:100,high:101,low:99,close:100,volume:10}]}};}};const make=()=>new MarketService({cacheDir:directory,universe:[['A','A','IT'],['B','B','IT']],provider,now:()=>now,paceMs:0});try{const service=make();await service.ready;await Promise.all(Array.from({length:12},()=>service.ensureFresh()));assert.deepEqual(calls.sort(),['A','B']);calls=[];await service.ensureFresh();assert.deepEqual(calls,[]);now+=15*60000;await service.ensureFresh();assert.deepEqual(calls,['B']);const restarted=make();await restarted.ready;assert.equal(restarted.fetchState.attempts,2);calls=[];now+=15*60000;await restarted.ensureFresh();assert.deepEqual(calls,['B']);calls=[];now+=30*60000;await restarted.ensureFresh();assert.deepEqual(calls,[]);missing=false;now=at('2026-11-30T09:15:03');await restarted.ensureFresh();assert.deepEqual(calls.sort(),['A','B']);}finally{await rm(directory,{recursive:true,force:true});}});
test('scheduler uses one future wake-up rather than a permanent three-second loop and stops cleanly',async()=>{const now=at('2026-11-29T12:00:00'),wake=at('2026-11-30T09:15:03');let callback,delay,cleared=false,requests=0;const market={ready:Promise.resolve(),async ensureFresh(){requests++;},status:()=>({fetchPolicy:{nextCheckAt:wake}})};const stop=startMarketScheduler(market,{now:()=>now,setTimer:(fn,ms)=>{callback=fn;delay=ms;return 12;},clearTimer:id=>{assert.equal(id,12);cleared=true;}});await new Promise(resolve=>setImmediate(resolve));assert.equal(requests,1);assert.equal(delay,wake-now);stop();assert.equal(cleared,true);await callback();assert.equal(requests,1);});

test('live feed connected with backfilled session suppresses REST scans until market close',()=>{
  const openMs=at('2026-11-27T09:30:00'); // mid-session, market open
  const target=at('2026-11-27T15:30:00'); // market close (3:30 PM IST)
  const liveStatus={
    available:218,
    sessionDate:'2026-11-27',
    coverage:{complete:true},
    latestFetchedAt:openMs-5000,
    oldestFetchedAt:openMs-5000,
    liveFeed:{connected:true},
    failed:0,
  };
  const plan=marketFetchPlan(liveStatus,openMs);
  assert.equal(plan.mode,'live-feed');
  assert.equal(plan.shouldFetch,false);
  // next check should be at or after close+settle
  assert.ok(plan.nextCheckAt>=target,'scheduler should sleep until close');

  // Without live feed connected, same status still triggers REST
  const noFeed={...liveStatus,liveFeed:{connected:false}};
  const planNoFeed=marketFetchPlan(noFeed,openMs);
  assert.equal(planNoFeed.mode,'market');
  assert.equal(planNoFeed.shouldFetch,true);

  // With live feed but no backfill yet (available=0), still triggers REST backfill
  const noData={...liveStatus,available:0};
  const planNoData=marketFetchPlan(noData,openMs);
  assert.equal(planNoData.mode,'market');
  assert.equal(planNoData.shouldFetch,true);

  // With live feed but wrong session date, still triggers REST
  const staleDate={...liveStatus,sessionDate:'2026-11-26'};
  const planStale=marketFetchPlan(staleDate,openMs);
  assert.equal(planStale.mode,'market');
  assert.equal(planStale.shouldFetch,true);

  // With live feed and WebSocket ticks today, but NO REST backfill since open, still triggers REST backfill
  const wsOnlyNoBackfill={...liveStatus,latestFetchedAt:at('2026-11-26T15:35:00')};
  const planNeedsBackfill=marketFetchPlan(wsOnlyNoBackfill,openMs);
  assert.equal(planNeedsBackfill.mode,'market');
  assert.equal(planNeedsBackfill.shouldFetch,true);
});

test('nextPreopenRefresh targets 9:00 AM IST on trading days and skips weekends and holidays',()=>{
  assert.equal(nextPreopenRefresh(at('2026-12-17T15:35:00')),at('2026-12-18T09:00:00'));
  assert.equal(nextPreopenRefresh(at('2026-12-18T08:59:00')),at('2026-12-18T09:00:00'));
  assert.equal(nextPreopenRefresh(at('2026-12-18T09:00:00')),at('2026-12-21T09:00:00'));
  assert.equal(nextPreopenRefresh(at('2026-12-24T16:00:00')),at('2026-12-28T09:00:00'));
});

test('9:00 AM IST rollover clears yesterday intraday stocks while preserving daily and historical data and wakes scheduler at 9:00 AM',async()=>{
  const directory=await mkdtemp(path.join(os.tmpdir(),'orderblock-rollover-'));
  let now=at('2026-12-18T08:59:00');
  const provider={descriptor:{id:'fixture',name:'Fixture'},cacheVersion:1,async stock([symbol]){
    return {
      daily:{close:100},
      stock:{symbol,sessionDate:'2026-12-17',fetchedAt:at('2026-12-17T15:35:00'),bars:[{time:at('2026-12-17T15:29:00'),open:100,high:101,low:99,close:100,volume:10}]},
    };
  }};
  const make=()=>new MarketService({cacheDir:directory,universe:[['A','A','IT']],provider,now:()=>now,paceMs:0});
  try{
    const service=make();
    await service.ready;
    service.stocks.set('A',{symbol:'A',name:'A',sector:'IT',source:'fixture',adapterVersion:1,sessionDate:'2026-12-17',fetchedAt:at('2026-12-17T15:35:00'),bars:[{time:at('2026-12-17T15:29:00'),open:100,high:101,low:99,close:100,volume:10}]});
    service.daily.set('A',{close:100});

    let delay;
    const stop=startMarketScheduler(service,{now:()=>now,setTimer:(_fn,ms)=>{delay=ms;return 1;},clearTimer:()=>{}});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(delay,60000);
    assert.equal(service.status().sessionDate,'2026-12-17');
    stop();

    now=at('2026-12-18T09:00:00');
    const rolled=await service.rolloverIfDue();
    assert.equal(rolled,true);
    assert.equal(service.stocks.size,0);
    assert.equal(service.daily.get('A')?.close,100);
    assert.equal(service.status().sessionDate,null);
    assert.equal(service.fetchState.rolloverDate,'2026-12-18');

    const restarted=make();
    await restarted.ready;
    assert.equal(restarted.stocks.size,0);
    assert.equal(restarted.daily.get('A')?.close,100);
    assert.equal(restarted.fetchState.rolloverDate,'2026-12-18');
    assert.equal(await restarted.rolloverIfDue(),false);
  }finally{
    await rm(directory,{recursive:true,force:true});
  }
});

test('HomeConfluenceTracker resets active leaders and first-entry log on new-day rollover',()=>{
  const tracker=new HomeConfluenceTracker();
  const row={symbol:'ABB',direction:'bullish',rank:1,change:1.2,price:5000};
  tracker.observe('2026-12-17',{orderblock:[row],tredye:[row],blockradar:[row],'market-lab':[row]},at('2026-12-17T09:35:00'));
  assert.equal(tracker.getSummary().confluence4.bullish.length,1);
  assert.equal(tracker.getSummary().firstTop10.bullish.length,1);
  const resetSummary=tracker.observe(null,{orderblock:[],tredye:[],blockradar:[],'market-lab':[]},at('2026-12-18T09:00:00'));
  assert.equal(resetSummary.confluence4.bullish.length,0);
  assert.equal(resetSummary.firstTop10.bullish.length,0);
});

test('live ticks seed empty MarketService after crash/restart and trigger targeted REST backfill for full history',async()=>{
  const now=at('2026-12-18T09:23:00');
  const calls=[];
  const provider={
    descriptor:{id:'fixture',name:'Fixture'},
    cacheVersion:1,
    async stock([symbol]){
      calls.push(symbol);
      return {
        stock:{
          symbol,
          sessionDate:'2026-12-18',
          fetchedAt:now,
          previousClose:100,
          bars:[
            {time:at('2026-12-18T09:15:00'),open:100,high:102,low:99,close:101,volume:10},
            {time:at('2026-12-18T09:23:00'),open:101,high:103,low:101,close:102,volume:12},
          ],
        },
      };
    },
  };
  const service=new MarketService({
    universe:[['A','A','IT'],['B','B','IT']],
    provider,
    liveFeed:{status:()=>({connected:true})},
    now:()=>now,
    paceMs:0,
  });
  await service.ready;

  // Live tick arrives for A before REST backfill runs
  const changed=service.applyLiveUpdates([{
    symbol:'A',
    prevClose:100,
    receivedAt:now,
    bar:{sessionDate:'2026-12-18',time:at('2026-12-18T09:23:00'),open:101,high:103,low:101,close:102,volume:12},
  }]);
  assert.equal(changed,true);
  assert.equal(service.stocks.get('A').liveSeeded,true);
  assert.equal(service.status().available,1);
  assert.equal(service.status().liveSeeded,1);

  // Partial / live-seeded state must NOT suppress REST backfill
  const plan=service.status().fetchPolicy;
  assert.equal(plan.mode,'market');
  assert.equal(plan.shouldFetch,true);

  await service.ensureFresh();
  assert.deepEqual(calls.sort(),['A','B']);
  assert.equal(service.stocks.get('A').liveSeeded,undefined);
  assert.equal(service.stocks.get('A').bars.length,2);
  assert.equal(service.status().fetchPolicy.mode,'live-feed');
  assert.equal(service.status().fetchPolicy.shouldFetch,false);
});

test('OrderBlock BoardService excludes unavailable partial-open stocks and attaches debug diagnostics',async()=>{
  const bars0920=Array.from({length:12},(_,i)=>({time:at('2026-12-18T09:20:00')+i*60000,open:100+i,high:102+i,low:99+i,close:101+i,volume:100+i}));
  const snapshot={
    sessionDate:'2026-12-18',
    revision:1,
    source:'upstox',
    status:{coverage:{eligible:2,available:2}},
    stocks:[
      {symbol:'ALPHA',name:'Alpha',sector:'IT',source:'upstox',sessionDate:'2026-12-18',previousClose:99,bars:bars0920},
      {symbol:'BETA',name:'Beta',sector:'BANK',source:'upstox',sessionDate:'2026-12-18',previousClose:120,bars:bars0920.map((b,i)=>({...b,open:120-i,high:121-i,low:118-i,close:119-i}))},
    ],
  };
  const boards=new BoardService({snapshot:()=>snapshot});
  const board=await boards.board({window:'day'});
  assert.equal(board.analysis.available,0);
  assert.ok(board.analysis.debug);
  assert.equal(board.analysis.debug.reasons[0].count,2);
  assert.equal(board.stocks.some(s=>s.rank>0||s.leaderRank>0),false);
});

test('MarketService retries missing opening candles up to 3 times when liveFeed is connected',async()=>{
  let now=at('2026-12-18T09:25:00');
  let calls=0;
  const provider={
    descriptor:{id:'fixture',name:'Fixture'},
    cacheVersion:1,
    async stock([symbol]){
      calls++;
      return {stock:{symbol,sessionDate:'2026-12-18',fetchedAt:now,previousClose:100,bars:[{time:at('2026-12-18T09:20:00'),open:100,high:101,low:99,close:100,volume:10}]}};
    },
  };
  const service=new MarketService({universe:[['A','A','IT']],provider,liveFeed:{status:()=>({connected:true})},now:()=>now,paceMs:0});
  await service.ready;
  service.stocks.set('A',{symbol:'A',name:'A',sector:'IT',source:'fixture',adapterVersion:1,sessionDate:'2026-12-18',fetchedAt:now,previousClose:100,bars:[{time:at('2026-12-18T09:20:00'),open:100,high:101,low:99,close:100,volume:10}]});
  assert.equal(service.status().missingOpen,1);
  assert.equal(service.status().fetchPolicy.shouldFetch,true);
  await service.ensureFresh();
  assert.equal(calls,1);
  now+=130000;
  await service.ensureFresh();
  assert.equal(calls,2);
  now+=130000;
  await service.ensureFresh();
  assert.equal(calls,3);
  now+=130000;
  assert.equal(service.status().fetchPolicy.shouldFetch,false);
});

test('SnapshotRecorder auto-record window only runs on trading weekdays, skipping weekends and NSE holidays',()=>{
  const recorder=new SnapshotRecorder({snapshotsDir:os.tmpdir(),configPath:path.join(os.tmpdir(),'nonexistent-replay-cfg.json')});
  const cfg={autoRecord:true,startHour:9,startMinute:15,endHour:12,endMinute:0};
  assert.equal(recorder.isWithinWindow(at('2026-12-18T09:30:00'),cfg),true);
  assert.equal(recorder.isWithinWindow(at('2026-12-19T09:30:00'),cfg),false); // Saturday
  assert.equal(recorder.isWithinWindow(at('2026-12-20T09:30:00'),cfg),false); // Sunday
  assert.equal(recorder.isWithinWindow(at('2026-12-25T09:30:00'),cfg),false); // Christmas holiday
});

test('getConfluenceTimeline supports 1/4..4/4 levels and records PDH/PDL breakouts only on completed 5m candles',()=>{
  const stubRecorder={
    loadDate:()=>({
      orderblock:[{ts:at('2026-12-18T09:15:00'),hhmm:'09:15',timeIst:'09:15 AM',stocks:[
        {symbol:'BULLOK',side:'BULL',rank:1,price:105},
        {symbol:'BULLRUN',side:'BULL',rank:2,price:101},
        {symbol:'BEAROK',side:'BEAR',rank:1,price:95},
      ]}],
      tredye:[],
      blockradar:[],
      'market-lab':[],
    }),
  };
  const analyzer=new SnapshotAnalyzer(stubRecorder);
  // 09:15-09:19 (completed because 09:20 exists) + 09:20-09:22 (running, must NOT count)
  const bars=(closes)=>closes.map((c,i)=>({time:at('2026-12-18T09:15:00')+i*60000,open:c,high:c+1,low:c-1,close:c,volume:10}));
  const marketBarsBySymbol=new Map([
    ['BULLOK',bars([100,101,102,103,106, 106])], // 09:15-09:19 closes at 106 > 105 PDH -> confirmed 09:20 AM
    ['BULLRUN',bars([100,100,100,100,100, 109])], // running 09:20 candle at 109 > 105, NOT completed -> null
    ['BEAROK',bars([100,99,98,97,94, 94])], // 09:15-09:19 closes at 94 < 95 PDL -> confirmed 09:20 AM
  ]);
  const dailyLevelsBySymbol=new Map([
    ['BULLOK',{pdh:105,pdl:95}],
    ['BULLRUN',{pdh:105,pdl:95}],
    ['BEAROK',{pdh:105,pdl:95}],
  ]);
  const res=analyzer.getConfluenceTimeline({date:'2026-12-18',topN:10,stepMinutes:1,minEngines:1,onlyHits:true,marketBarsBySymbol,dailyLevelsBySymbol});
  assert.equal(res.minEngines,1);
  assert.equal(res.intervals.length,1);
  const iv=res.intervals[0];
  assert.equal(iv.bullish.find(s=>s.symbol==='BULLOK').pdhlBreakoutTimeIst,'09:20 AM');
  assert.equal(iv.bullish.find(s=>s.symbol==='BULLRUN').pdhlBreakoutTimeIst,null);
  assert.equal(iv.bearish.find(s=>s.symbol==='BEAROK').pdhlBreakoutTimeIst,'09:20 AM');
});

test('PDHL breakout ignores any completed 5m candle closing after 1:00 PM IST',()=>{
  const stubRecorder={
    loadDate:()=>({
      orderblock:[{ts:at('2026-12-18T09:15:00'),hhmm:'09:15',timeIst:'09:15 AM',stocks:[
        {symbol:'AT1PM',side:'BULL',rank:1,price:100},
        {symbol:'AFTER1PM',side:'BULL',rank:2,price:100},
      ]}],
      tredye:[],
      blockradar:[],
      'market-lab':[],
    }),
  };
  const analyzer=new SnapshotAnalyzer(stubRecorder);
  // 12:55-12:59 closes at 13:00 (1:00 PM) -> allowed; 13:00-13:04 closes at 13:05 (1:05 PM) -> ignored
  const makeBars=(breakAt)=>{
    const start=at('2026-12-18T12:55:00');
    return Array.from({length:12},(_,i)=>({time:start+i*60000,open:100,high:101,low:99,close:i===breakAt?106:100,volume:10}));
  };
  const marketBarsBySymbol=new Map([
    ['AT1PM',makeBars(4)],     // 12:59 close = 106 -> 5m close at 01:00 PM
    ['AFTER1PM',makeBars(9)],  // 13:04 close = 106 -> 5m close at 01:05 PM
  ]);
  const dailyLevelsBySymbol=new Map([
    ['AT1PM',{pdh:105,pdl:95}],
    ['AFTER1PM',{pdh:105,pdl:95}],
  ]);
  const res=analyzer.getConfluenceTimeline({date:'2026-12-18',topN:10,stepMinutes:1,minEngines:1,onlyHits:true,marketBarsBySymbol,dailyLevelsBySymbol});
  assert.equal(res.intervals[0].bullish.find(s=>s.symbol==='AT1PM').pdhlBreakoutTimeIst,'01:00 PM');
  assert.equal(res.intervals[0].bullish.find(s=>s.symbol==='AFTER1PM').pdhlBreakoutTimeIst,null);
});

test('1st 30m ORB breakout checks 5m close beyond 09:15-09:45 range up to 1:00 PM IST',()=>{
  const stubRecorder={
    loadDate:()=>({
      orderblock:[{ts:at('2026-12-18T09:15:00'),hhmm:'09:15',timeIst:'09:15 AM',stocks:[
        {symbol:'ORB30',side:'BULL',rank:1,price:100},
        {symbol:'ORB_LATE',side:'BULL',rank:2,price:100},
        {symbol:'ORB_BEAR',side:'BEAR',rank:1,price:100},
      ]}],
      tredye:[],
      blockradar:[],
      'market-lab':[],
    }),
  };
  const analyzer=new SnapshotAnalyzer(stubRecorder);
  const start=at('2026-12-18T09:15:00');
  // ORB30: 30m high = 105 (09:15-09:44), closes 106 at 09:49 (5m close 09:50 AM)
  const orb30Bars=Array.from({length:80},(_,i)=>({
    time:start+i*60000,open:100,high:i<30?105:107,low:99,close:i===34?106:100,volume:10,
  }));
  // ORB_LATE: 30m high = 105 (09:15-09:44), stays <=105 until 10:24 where it closes 106 (5m close 10:25 AM)
  const orbLateBars=Array.from({length:80},(_,i)=>({
    time:start+i*60000,open:100,high:i<30?105:107,low:99,close:i===69?106:100,volume:10,
  }));
  // ORB_BEAR: 30m low = 95 (09:15-09:44), closes 94 at 10:24 (5m close 10:25 AM)
  const orbBearBars=Array.from({length:80},(_,i)=>({
    time:start+i*60000,open:100,high:101,low:i<30?95:93,close:i===69?94:100,volume:10,
  }));
  const marketBarsBySymbol=new Map([
    ['ORB30',orb30Bars],
    ['ORB_LATE',orbLateBars],
    ['ORB_BEAR',orbBearBars],
  ]);
  const res=analyzer.getConfluenceTimeline({date:'2026-12-18',topN:10,stepMinutes:1,minEngines:1,onlyHits:true,marketBarsBySymbol});
  const iv=res.intervals[0];
  const s30=iv.bullish.find(s=>s.symbol==='ORB30');
  const slate=iv.bullish.find(s=>s.symbol==='ORB_LATE');
  const sb=iv.bearish.find(s=>s.symbol==='ORB_BEAR');
  assert.equal(s30.orbBreakoutTimeIst,'09:50 AM');
  assert.equal(s30.orbBreakoutTag,'30m');
  assert.equal(slate.orbBreakoutTimeIst,'10:25 AM');
  assert.equal(slate.orbBreakoutTag,'30m');
  assert.equal(sb.orbBreakoutTimeIst,'10:25 AM');
  assert.equal(sb.orbBreakoutTag,'30m');
});

test('EngineFilterScanner logs unconfirmed PDHL pre-alerts, promotes to confirmed BUY, and persists daily log',async()=>{
  const alertsDir=await mkdtemp(path.join(os.tmpdir(),'orderblock-alerts-'));
  try{
    const start=at('2026-12-18T09:15:00');
    // 10 completed 5m bars (50 1m bars): steady uptrend below PDH=130, then breaks 130 at bar 9 (10:00)
    const prevStart=at('2026-12-17T09:15:00');
    const prevBars=Array.from({length:165},(_,i)=>({time:prevStart+i*60000,open:100,high:i>=45&&i<60?104:i>=150?120:101,low:99,close:i>=120&&i<150?106:100.5,volume:1000}));
    // 10 completed 5m bars: rise to 105 (pivot at 5m bar 3), pullback to 102, break above 105 to 112 (still below PDH=120)
    const prices1m=[100,100.5,101,101.5,102, 102,102.5,103,103.5,104, 104,104.5,105,104.5,104, 104,105,106,105.5,105, 105,104.5,104,103.5,103, 103,103.5,104,104.5,104, 104,104.5,105,105.2,105, 105,107,109,111,113, 113,114,115,116,117];
    const barsPhase1=prices1m.map((c,i)=>({time:start+i*60000,open:i?prices1m[i-1]:100,high:c+0.3,low:c-0.3,close:c,volume:1000+i*60}));
    let stocks=[{symbol:'SUNPHARMA',sessionDate:'2026-12-18',previousClose:100,bars:barsPhase1}];
    const stubMarket={
      snapshot:()=>({sessionDate:'2026-12-18',stocks}),
      historical:{list:async()=>['2026-12-17'],get:async()=>({stocks:[{symbol:'SUNPHARMA',bars:prevBars}]})},
    };
    const scanner=new EngineFilterScanner({market:stubMarket,alertsDir,now:()=>at('2026-12-18T10:00:00')});
    await scanner.scanDate('2026-12-18');
    let summary=scanner.getSummary('2026-12-18');
    assert.equal(summary.confirmed.bullish.length,0);
    assert.equal(summary.unconfirmed.bullish.length,1);
    assert.equal(summary.unconfirmed.bullish[0].tag,'PDHL ❌');

    // Now add 5 more 1m bars closing above PDH=120
    const barsPhase2=[
      ...barsPhase1,
      ...Array.from({length:5},(_,i)=>({time:start+(45+i)*60000,open:117+i*1,high:123,low:116.8,close:122,volume:4000})),
    ];
    stocks=[{symbol:'SUNPHARMA',sessionDate:'2026-12-18',previousClose:100,bars:barsPhase2}];
    await scanner.scanDate('2026-12-18');
    summary=scanner.getSummary('2026-12-18');
    assert.equal(summary.unconfirmed.bullish.length,0);
    assert.equal(summary.confirmed.bullish.length,1);
    assert.equal(summary.confirmed.bullish[0].tag,'BUY');
    assert.equal(summary.eventsCount,2);
  }finally{
    await rm(alertsDir,{recursive:true,force:true});
  }
});

test('SnapshotAnalyzer.getDayTopEntries returns all stocks entering Top 3/5/10 across entire day with 1st arrival time',()=>{
  const stubRecorder={
    loadDate:()=>({
      orderblock:[
        {ts:at('2026-12-18T09:15:00'),timeIst:'09:15 AM',stocks:[
          {symbol:'AAA',side:'BULL',rank:2,price:100,changePct:1.1},
          {symbol:'BBB',side:'BULL',rank:4,price:200,changePct:0.8},
          {symbol:'CCC',side:'BEAR',rank:1,price:300,changePct:-2.0},
        ]},
        {ts:at('2026-12-18T09:16:00'),timeIst:'09:16 AM',stocks:[
          {symbol:'AAA',side:'BULL',rank:1,price:101,changePct:2.1},
          {symbol:'BBB',side:'BULL',rank:5,price:201,changePct:1.3},
        ]},
      ],
      tredye:[
        {ts:at('2026-12-18T09:16:00'),timeIst:'09:16 AM',stocks:[
          {symbol:'AAA',side:'BULL',rank:3,price:101,changePct:2.1},
          {symbol:'DDD',side:'BULL',rank:1,price:400,changePct:3.0},
        ]},
      ],
    }),
  };
  const analyzer=new SnapshotAnalyzer(stubRecorder);
  const top3=analyzer.getDayTopEntries({date:'2026-12-18',engine:'orderblock',topN:3});
  assert.deepEqual(top3.bullish.map(x=>x.symbol),['AAA']);
  assert.equal(top3.bullish[0].firstTimeIst,'09:15 AM');
  assert.equal(top3.bullish[0].entryRank,2);
  assert.equal(top3.bullish[0].bestRank,1);
  assert.equal(top3.bullish[0].minutesInTopN,2);
  assert.deepEqual(top3.bearish.map(x=>x.symbol),['CCC']);

  const top5All=analyzer.getDayTopEntries({date:'2026-12-18',engine:'all',topN:5});
  assert.deepEqual(top5All.byEngine.orderblock.bullish.map(x=>x.symbol),['AAA','BBB']);
  assert.deepEqual(top5All.byEngine.tredye.bullish.map(x=>x.symbol),['DDD','AAA']);
  assert.equal(top5All.byEngine.orderblock.bullish[0].engineCount,2);
  assert.deepEqual(top5All.byEngine.orderblock.bullish[0].enginesInTopN,['orderblock','tredye']);
  assert.equal(top5All.byEngine.tredye.bullish[0].firstTimeIst,'09:16 AM');

  const dailyLevelsBySymbol=new Map([
    ['AAA',{pdh:100.5,pdl:99}],
    ['BBB',{pdh:205,pdl:198}],
  ]);
  const b0915=at('2026-12-18T09:15:00');
  const marketBarsBySymbol=new Map([
    ['AAA',[
      {time:b0915,open:100,high:100.4,low:99.8,close:100.2},
      {time:b0915+4*60000,open:100.2,high:100.5,low:100,close:100.3},
      {time:b0915+5*60000,open:100.3,high:101,low:100.2,close:100.8},
      {time:b0915+9*60000,open:100.8,high:101.2,low:100.7,close:101.1},
    ]],
    ['BBB',[
      {time:b0915,open:200,high:201,low:199,close:200.5},
      {time:b0915+4*60000,open:200.5,high:201,low:200,close:200.8},
    ]],
  ]);
  const top5Pdhl=analyzer.getDayTopEntries({date:'2026-12-18',engine:'orderblock',topN:5,dailyLevelsBySymbol,marketBarsBySymbol});
  assert.equal(top5Pdhl.byEngine.orderblock.bullish[0].pdhlBreakoutTimeIst,'09:25 AM');
  assert.equal(top5Pdhl.byEngine.orderblock.bullish[1].pdhlBreakoutTimeIst,null);
});
