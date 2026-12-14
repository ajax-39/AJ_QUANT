import test from 'node:test';
import assert from 'node:assert/strict';
import {acceptsGzip} from '../server/http-response.mjs';
import {sendJson} from '../server/http-response.mjs';
import {createServer,request} from 'node:http';
import {gunzipSync} from 'node:zlib';
import {analyzeStock,rankStocks,rankAnalyzedStocks} from '../public/assets/engine.js';
test('gzip negotiation respects a client that disables gzip',()=>{assert.equal(acceptsGzip('br, gzip, deflate'),true);assert.equal(acceptsGzip('gzip;q=0, br'),false);assert.equal(acceptsGzip('gzip; q=0.5'),true);assert.equal(acceptsGzip(''),false);});
test('separate analysis and ranking preserve scores, zones and pick decisions',()=>{
 const start=Date.parse('2026-11-27T09:15:00+05:30'),stocks=Array.from({length:24},(_,i)=>({symbol:'TEST'+i,sector:'SECTOR'+i%5,previousClose:100,averageDailyMove:3,bars:Array.from({length:120},(_,j)=>{const open=100+j*(i%2?-.02:.02),close=open+(i%2?-.01:.01);return {time:start+j*60000,open,close,low:Math.min(open,close)-.1,high:Math.max(open,close)+.1,volume:100+j};})}));
 assert.deepEqual(rankAnalyzedStocks(stocks.map(s=>analyzeStock(s)).filter(Boolean)),rankStocks(stocks));
});
test('compressed market JSON decodes unchanged and HEAD has no response body',async()=>{
 const payload={stocks:Array.from({length:100},(_,i)=>({symbol:'STOCK'+i,price:100+i}))},server=createServer((req,res)=>sendJson(req,res,payload));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const read=(encoding,method='GET')=>new Promise((resolve,reject)=>{const req=request({hostname:'127.0.0.1',port:server.address().port,method,headers:{'Accept-Encoding':encoding}},res=>{const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('end',()=>resolve({headers:res.headers,body:Buffer.concat(chunks)}));});req.on('error',reject);req.end();});
 try{const plain=await read('gzip;q=0'),compressed=await read('gzip');assert.equal(plain.headers['content-encoding'],undefined);assert.equal(compressed.headers['content-encoding'],'gzip');assert.deepEqual(JSON.parse(gunzipSync(compressed.body)),payload);assert(compressed.body.length<plain.body.length);assert.equal((await read('gzip','HEAD')).body.length,0);}finally{await new Promise(resolve=>server.close(resolve));}
});
