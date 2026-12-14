import test from 'node:test';import assert from 'node:assert/strict';
import {encodeMarket,decodeMarket,readMarketResponse,MARKET_MEDIA_TYPE} from '../public/assets/market-wire.js';
import {refreshOnConnect} from '../public/assets/refresh-policy.js';
import {MarketService} from '../server/market-service.mjs';
import {sendBytes} from '../server/http-response.mjs';
import {createServer,request} from 'node:http';
import {gunzipSync} from 'node:zlib';
const at=Date.parse('2026-11-27T09:15:00+05:30');
const makeMarket=()=>({revision:3,sessionDate:'2026-11-27',status:{coverage:{complete:true}},stocks:[{symbol:'PRECISE',previousClose:101.1,bars:[{time:at,open:101.1,high:102.2,low:100.3,close:101.9,volume:9007199254740991,note:'extra candle field'},{time:at+120000,open:101,high:102,low:100,close:102,volume:0}]},{symbol:'FLOAT32',bars:[{time:at,open:Math.fround(123.45),high:124,low:122,close:Math.fround(123.5),volume:1234}]}]});
test('compact transport roundtrips exact OHLCV, metadata, gaps and additional candle fields',()=>{
 const market=makeMarket(),before=structuredClone(market),bytes=encodeMarket(market);
 assert.deepEqual(decodeMarket(bytes.buffer),before);assert.deepEqual(market,before);
});
test('compact transport handles empty stocks and timestamp ranges requiring 64 bits',()=>{
 const market=makeMarket();market.stocks[0].bars[1].time=at+0x100000000;market.stocks.push({symbol:'EMPTY',bars:[]});
 assert.deepEqual(decodeMarket(encodeMarket(market).buffer),market);
 assert.deepEqual(decodeMarket(encodeMarket({stocks:[]}).buffer),{stocks:[]});
});
test('compact decoder rejects unknown versions and truncated payloads',()=>{
 const bytes=encodeMarket(makeMarket());assert.throws(()=>decodeMarket(bytes.buffer.slice(0,7)),/Unsupported/);
 const corrupt=bytes.slice();corrupt[0]=0;assert.throws(()=>decodeMarket(corrupt.buffer),/Unsupported/);
 assert.throws(()=>decodeMarket(bytes.buffer.slice(0,12)),/header/);assert.throws(()=>decodeMarket(bytes.buffer.slice(0,-1)),/candles/);
});
test('market reader supports negotiated compact data and the existing JSON API',async()=>{
 const market=makeMarket();assert.deepEqual(await readMarketResponse(new Response(encodeMarket(market),{headers:{'Content-Type':MARKET_MEDIA_TYPE}})),market);
 assert.deepEqual(await readMarketResponse(Response.json(market)),market);
});
const closing=()=>({available:218,marketHours:false,coverage:{complete:true},sessionDate:'2026-11-27',latestFetchedAt:Date.parse('2026-11-27T15:35:00+05:30'),freshness:{latestCandleAt:Date.parse('2026-11-27T15:29:00+05:30')}});
test('complete closing data is reused on weekends and before the next opening bell',()=>{
 assert.equal(refreshOnConnect(closing(),Date.parse('2026-11-29T23:00:00+05:30')),false);
 assert.equal(refreshOnConnect(closing(),Date.parse('2026-11-30T09:00:00+05:30')),false);
});
test('live, missing, partial and older sessions still request refreshes',()=>{
 const now=Date.parse('2026-11-30T09:20:00+05:30');assert.equal(refreshOnConnect({...closing(),marketHours:true},now),true);
 assert.equal(refreshOnConnect({...closing(),available:0},now),true);assert.equal(refreshOnConnect({...closing(),coverage:{complete:false}},now),true);
 assert.equal(refreshOnConnect({...closing(),sessionDate:'2026-11-26'},Date.parse('2026-11-29T23:00:00+05:30')),true);
});
test('provider failures and unverified calendars do not suppress an automatic retry',()=>{
 const now=Date.parse('2026-11-29T23:00:00+05:30');assert.equal(refreshOnConnect({...closing(),failed:1},now),true);assert.equal(refreshOnConnect({...closing(),session:{verified:false}},now),true);
});
test('a session cached before its final candles is refreshed after the close',()=>{
 const now=Date.parse('2026-11-27T16:00:00+05:30'),status={...closing(),latestFetchedAt:Date.parse('2026-11-27T15:15:00+05:30'),freshness:{latestCandleAt:Date.parse('2026-11-27T15:14:00+05:30')}};
 assert.equal(refreshOnConnect(status,now),true);status.freshness.latestCandleAt=Date.parse('2026-11-27T15:29:00+05:30');assert.equal(refreshOnConnect(status,now),false);
});
test('early overview keeps actual opening/latest candles, session isolation and full coverage metadata',()=>{
 const service=new MarketService({universe:[['A','Alpha','IT'],['B','Beta','BANK']],now:()=>Date.parse('2026-11-30T08:00:00+05:30')});
 const bars=makeMarket().stocks[0].bars;service.stocks.set('A',{symbol:'A',name:'Alpha',sector:'IT',sessionDate:'2026-11-27',previousClose:100,bars});
 service.stocks.set('B',{symbol:'B',name:'Beta',sector:'BANK',sessionDate:'2026-11-26',bars});
 const overview=service.overview();assert.equal(overview.kind,'overview');assert.equal(overview.stocks.length,1);
 assert.deepEqual(overview.stocks[0].bars,[bars[0],bars.at(-1)]);assert.equal(overview.stocks[0].previousClose,100);
 assert.equal(overview.status.coverage.eligible,2);assert.equal(overview.status.coverage.available,1);assert.equal(overview.status.coverage.complete,false);
 assert.equal(service.stocks.get('A').bars,bars);
});
test('binary HTTP responses retain media type, gzip integrity, no-store and empty HEAD bodies',async()=>{
 const market=makeMarket();market.stocks[0].bars=Array.from({length:100},(_,i)=>({...market.stocks[0].bars[0],time:at+i*60000}));const bytes=encodeMarket(market),server=createServer((req,res)=>sendBytes(req,res,bytes,MARKET_MEDIA_TYPE,'Accept, Accept-Encoding'));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const read=(method='GET')=>new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:server.address().port,method,headers:{'Accept-Encoding':'gzip'}},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({headers:res.headers,body:Buffer.concat(chunks)}));});req.on('error',reject);req.end();});
 try{const response=await read();assert.equal(response.headers['content-type'],MARKET_MEDIA_TYPE);assert.equal(response.headers['cache-control'],'no-store');assert.equal(response.headers.vary,'Accept, Accept-Encoding');assert.equal(response.headers['content-encoding'],'gzip');const raw=gunzipSync(response.body);assert.deepEqual(decodeMarket(Uint8Array.from(raw).buffer),market);assert.equal((await read('HEAD')).body.length,0);}finally{await new Promise(resolve=>server.close(resolve));}
});
