import test from 'node:test';import assert from 'node:assert/strict';
import {observedFlowPoints,sampleObservedFlow,observedFlowGeometry,nearestObservedFlow} from '../public/assets/observed-flow.js';
import {normalizeScannerOptions} from '../public/assets/scanner-options.js';
test('modern flow preserves actual positive and negative returns across zero',()=>{
 const points=observedFlowPoints({start:0,baseline:100,times:[0,60000,120000],closes:[102,99,101]});assert.deepEqual(points.map(p=>p.time),[0,60000,120000,180000]);for(const [i,expected]of [0,2,-1,1].entries())assert.ok(Math.abs(points[i].value-expected)<1e-10);assert.equal(observedFlowGeometry(points,t=>t/60000,v=>50-v*10).path,'M0.0,50.0 L1.0,30.0 L2.0,60.0 L3.0,40.0');
});
test('missing minute intervals break a path instead of inventing price movement',()=>{
 const points=observedFlowPoints({start:0,baseline:100,times:[0,60000,300000],closes:[101,102,99]});assert.deepEqual(points.map(p=>p.breakBefore),[false,false,false,true]);assert.equal(observedFlowGeometry(points,t=>t/60000,v=>v).path.match(/M/g).length,2);
});
test('display sampling retains true extremes and missing-interval boundaries',()=>{
 const points=Array.from({length:1000},(_,i)=>({time:i*60000,value:i===107?-90:i===703?120:Math.sin(i),breakBefore:i===500})),sample=sampleObservedFlow(points,100);assert.equal(sample[0],points[0]);assert.equal(sample.at(-1),points.at(-1));for(const i of [107,703,499,500])assert.ok(sample.includes(points[i]));assert.equal(sample.filter(p=>p.breakBefore).length,1);assert.ok(sample.length<110);
});
test('Classic defaults preserve explicitly selected Modern and constrain Classic to Day',()=>{
 assert.equal(normalizeScannerOptions().layout,'classic');assert.equal(normalizeScannerOptions({layout:'responsive',window:'15m'}).window,'15m');assert.equal(normalizeScannerOptions({layout:'responsive'}).layout,'responsive');assert.equal(normalizeScannerOptions({window:'15m'}).window,'day');assert.equal(normalizeScannerOptions({layout:'classic',window:'hour'}).window,'day');
});

test('flow geometry anchors connections to the last observation even after a missing-data gap',()=>{
 const points=observedFlowPoints({start:0,baseline:100,times:[0,60000,300000],closes:[101,102,99]}),geometry=observedFlowGeometry(points,t=>t/60000,v=>50-v*10);
 assert.equal(geometry.path,'M0.0,50.0 L1.0,40.0 L2.0,30.0 M6.0,60.0');assert.equal(geometry.gapPath,'M2.0,30.0 L6.0,60.0');assert.deepEqual(geometry.endpoint,{time:360000,value:points.at(-1).value,x:6,y:60});
});
test('flow endpoints retain their own timestamps and return values rather than spreading into rank rows',()=>{
 const x=t=>t/60000,y=v=>50-v*10;
 for(const close of [99,100,102]){const points=observedFlowPoints({start:0,baseline:100,times:[0,60000],closes:[100,close]}),geometry=observedFlowGeometry(points,x,y);assert.equal(geometry.endpoint.x,2);assert.equal(geometry.endpoint.y,Number(y(points.at(-1).value).toFixed(1)));assert.ok(geometry.path.endsWith(geometry.endpoint.x.toFixed(1)+','+geometry.endpoint.y.toFixed(1)));}
 assert.deepEqual(observedFlowGeometry([],x,y),{path:'',gapPath:'',endpoint:null});
});

test('touch follows projected prices rather than final ranking and preserves missing intervals',()=>{
 const paths=[{symbol:'UP',points:[{x:0,y:50},{x:50,y:10},{x:100,y:30}]},{symbol:'DOWN',points:[{x:0,y:50},{x:50,y:90},{x:100,y:70}]}];
 assert.equal(nearestObservedFlow(paths,50,12),'UP');assert.equal(nearestObservedFlow(paths,50,88),'DOWN');assert.equal(nearestObservedFlow(paths,75,20),'UP');assert.equal(nearestObservedFlow(paths,-1,20),null);assert.equal(nearestObservedFlow(paths,101,20),null);
 const gap=[{symbol:'GAP',points:[{x:0,y:50},{x:30,y:20},{x:80,y:10,breakBefore:true},{x:100,y:0}]}];assert.equal(nearestObservedFlow(gap,50,15),null);assert.equal(nearestObservedFlow(gap,80,10),'GAP');assert.equal(nearestObservedFlow([],0,0),null);
});
