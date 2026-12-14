import test from 'node:test';import assert from 'node:assert/strict';
import {validateDerivativeSnapshot as validate,futuresBuildup,optionPositioning,oiAccumulationZone} from '../public/assets/derivatives.js';
const start=Date.parse('2026-11-27T09:15:00+05:30'),contract=(extra={})=>({symbol:'ALPHA',expiry:'2026-12-29',price:100,oi:20,lotSize:50,oiUnit:'contracts',...extra});
const snapshot=(extra={})=>validate({version:1,kind:'futures',source:'Fixture capture',reference:'test-only',at:start,complete:true,expectedContracts:1,contracts:[contract()],...extra});
test('four buildup classes use near-month price and actual matched OI changes',()=>{
 for(const [price,oi,label]of [[101,25,'LONG BUILD-UP'],[99,25,'SHORT BUILD-UP'],[101,15,'SHORT COVERING'],[99,15,'LONG UNWINDING']]){const result=futuresBuildup(snapshot(),snapshot({at:start+60000,contracts:[contract({price,oi})]}),'ALPHA');assert.equal(result.label,label);assert.equal(result.available,true);assert.equal(result.oiUnit,'underlying');}
});
test('rollover aggregation uses all matching months while price comes from the near month',()=>{
 const contracts=[contract(),contract({expiry:'2027-01-28',price:200,oi:30})],a=snapshot({expectedContracts:2,contracts}),b=snapshot({at:start+60000,expectedContracts:2,contracts:[contract({price:101,oi:15}),contract({expiry:'2027-01-28',price:190,oi:40})]});const r=futuresBuildup(a,b,'ALPHA');assert.equal(r.priceChange,1);assert.equal(r.oiChange,250);assert.equal(r.label,'LONG BUILD-UP');
 const rolled=snapshot({at:start+60000,contracts:[contract({expiry:'2027-01-28'})]});assert.equal(futuresBuildup(snapshot(),rolled,'ALPHA').available,false);
});
test('unmatched sources, incomplete sets, stale data and changed lot sizes remain unavailable',()=>{
 for(const b of [snapshot({source:'Other',at:start+60000}),snapshot({complete:false,at:start+60000}),snapshot({at:start+60000,contracts:[contract({lotSize:25})]})])assert.equal(futuresBuildup(snapshot(),b,'ALPHA').available,false);
 assert.equal(futuresBuildup(snapshot(),snapshot({at:start+60000}),'ALPHA',{now:start+300000}).available,false);
 assert.equal(futuresBuildup(snapshot(),snapshot(),'ALPHA').available,false);
});
test('schema rejects guessed units, fractional contract OI, seconds, duplicate rows and expired contracts',()=>{
 for(const extra of [{at:start/1000},{contracts:[contract({oiUnit:'lots'})]},{contracts:[contract({oi:1.5})]},{contracts:[contract(),contract()],expectedContracts:2},{contracts:[contract({expiry:'2026-11-26'})]}])assert.throws(()=>snapshot(extra));
 assert.equal(snapshot({expectedContracts:undefined}).complete,false);
});
test('option positioning separates expiries, preserves tied peaks and handles a zero call denominator',()=>{
 const rows=[contract({side:'call',strike:100,oi:0}),contract({side:'put',strike:100,oi:10}),contract({side:'put',strike:110,oi:10})],s=snapshot({kind:'options',contracts:rows,expectedContracts:3});const r=optionPositioning(s,'ALPHA','2026-12-29');assert.equal(r.pcr,null);assert.deepEqual(r.putSupportStrikes,[100,110]);assert.deepEqual(r.callResistanceStrikes,[]);assert.equal(optionPositioning(s,'ALPHA','2027-01-28').available,false);
});
test('OI accumulation is an endpoint price range, never an OHLC structural order block',()=>{
 const r=oiAccumulationZone(snapshot(),snapshot({at:start+60000,contracts:[contract({price:102,oi:25})]}),'ALPHA');assert.equal(r.label,'OI ACCUMULATION RANGE');assert.deepEqual([r.low,r.high],[100,102]);assert.match(r.method,/not an observed/);assert.equal(oiAccumulationZone(snapshot(),snapshot({at:start+60000,contracts:[contract({price:102,oi:15})]}),'ALPHA').available,false);
});
