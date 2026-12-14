import test from 'node:test';
import assert from 'node:assert/strict';
import {aggregateBars,vwapSeries,findOrderBlocks,rankStocks,sizePosition,tradePnL,importMarketData,parseCSV} from '../public/assets/engine.js';
import {createSampleMarket} from '../public/assets/sample-data.js';

const start=Date.parse('2026-09-30T09:15:00+05:30');
const bar=(i,open=100,close=100.4,volume=100)=>({time:start+i*60000,open,close,high:Math.max(open,close)+.2,low:Math.min(open,close)-.2,volume});

test('VWAP weights typical price by volume; aggregation preserves OHLCV',()=>{
  const input=[bar(0,100,101,100),bar(1,101,103,300),bar(2,103,102,200)];
  const typical=b=>(b.high+b.low+b.close)/3;
  assert.equal(vwapSeries(input).at(-1),(typical(input[0])*100+typical(input[1])*300+typical(input[2])*200)/600);
  const grouped=aggregateBars(input,5);
  assert.equal(grouped.length,1);assert.equal(grouped[0].open,100);assert.equal(grouped[0].close,102);assert.equal(grouped[0].high,103.2);assert.equal(grouped[0].low,99.8);assert.equal(grouped[0].volume,600);
});
test('structural break selects the opposite candle and invalidates on a later close beyond it',()=>{
  const bars=Array.from({length:7},(_,i)=>bar(i));bars.push(bar(7,100.5,100.1));bars.push(bar(8,100.1,102,400));
  const zone=findOrderBlocks(bars).find(z=>z.direction==='bullish');assert.ok(zone);assert.equal(zone.index,7);assert.equal(zone.active,true);assert.ok(Math.abs(zone.low-99.9)<1e-8);
  bars.push(bar(9,102,99,100));const invalid=findOrderBlocks(bars).find(z=>z.index===7&&z.direction==='bullish');assert.equal(invalid.active,false);assert.equal(invalid.invalidatedAt,9);
});
test('ranks are consecutive per side and picks respect sector and event restrictions',()=>{
  const stocks=rankStocks(createSampleMarket(),340);
  for(const side of ['bullish','bearish']){
    const list=stocks.filter(s=>s.direction===side&&!s.choppy).sort((a,b)=>a.rank-b.rank);
    assert.ok(list.length>10);assert.deepEqual(list.map(s=>s.rank),list.map((_,i)=>i+1));
    const picks=list.filter(s=>s.pick);assert.ok(picks.length>0);assert.ok(picks.length<=3);assert.ok(picks.every(s=>!s.eventRisk&&s.zone?.active));
    for(const sector of new Set(picks.map(s=>s.sector)))assert.ok(picks.filter(s=>s.sector===sector).length<=2);
  }
  assert.ok(stocks.every(s=>Number.isFinite(s.score)&&s.score>=0&&s.score<=99));
});
test('cash position sizing respects both capital and risk budget for either direction',()=>{
  const long=sizePosition({capital:10000,riskPercent:1,entry:100,stop:98,target:106});assert.equal(long.quantity,50);assert.equal(long.risk,100);assert.equal(long.rr,3);
  const short=sizePosition({capital:10000,riskPercent:2,entry:100,stop:102,target:94});assert.equal(short.quantity,100);assert.equal(short.reward,600);
  const cashLimited=sizePosition({capital:1000,riskPercent:10,entry:200,stop:199,target:203});assert.equal(cashLimited.quantity,5);
  assert.equal(sizePosition({capital:10000,riskPercent:1,entry:100,stop:100,target:110}).valid,false);
  assert.equal(sizePosition({capital:10000,riskPercent:1,entry:100,stop:98,target:90}).valid,false);
  assert.equal(sizePosition({capital:10000,riskPercent:NaN,entry:100,stop:98,target:110}).valid,false);
});
test('journal distinguishes open positions and calculates long and short P&L',()=>{
  assert.equal(tradePnL({side:'long',entry:100,exit:110,quantity:10}),100);assert.equal(tradePnL({side:'short',entry:100,exit:90,quantity:10}),100);assert.equal(tradePnL({side:'short',entry:100,exit:110,quantity:10}),-100);assert.equal(tradePnL({side:'long',entry:100,exit:null,quantity:10}),null);
});
test('CSV handles quoted commas, doubled quotes and line breaks',()=>{
  assert.deepEqual(parseCSV('symbol,name,notes\r\nSBIN,"Bank, India","one ""quote""\nand a line"'),[{symbol:'SBIN',name:'Bank, India',notes:'one "quote"\nand a line'}]);
  assert.throws(()=>parseCSV('a,b\n"broken,b'),/unclosed/);
});
test('imports normalize seconds, reject malformed OHLC and duplicate timestamps',()=>{
  const fixture={symbol:'SBIN',sector:'bank',bars:Array.from({length:15},(_,i)=>({...bar(i),time:(start+i*60000)/1000}))};
  const result=importMarketData(JSON.stringify(fixture));assert.equal(result[0].bars[0].time,start);assert.equal(result[0].sector,'BANK');
  fixture.bars[1].time=fixture.bars[0].time;assert.throws(()=>importMarketData(JSON.stringify(fixture)),/duplicate/);
  fixture.bars[1].time=(start+60000)/1000;fixture.bars[1].low=105;assert.throws(()=>importMarketData(JSON.stringify(fixture)),/invalid OHLC/);
  fixture.bars[1]=bar(1);fixture.bars[1].time='2026-09-30T09:16:00';assert.throws(()=>importMarketData(JSON.stringify(fixture)),/explicit timezone/);
  fixture.bars[1]=bar(1);fixture.bars[1].time=start+86400000;assert.throws(()=>importMarketData(JSON.stringify(fixture)),/one trading session/);
});
