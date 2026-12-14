import test from 'node:test';
import assert from 'node:assert/strict';
import {constrainFlowY,orderFlowLanes} from '../public/assets/flow-routing.js';
test('bullish and bearish lanes stay in their own contiguous sections even with mixed percentiles',()=>{
 const stocks=[{s:'B1',g:'bear',p:.99},{s:'U1',g:'bull',p:.1},{s:'B2',g:'bear',p:.2},{s:'U2',g:'bull',p:.8}];
 const ordered=orderFlowLanes(stocks);assert.deepEqual(ordered.map(s=>s.s),['U2','U1','B1','B2']);assert.equal(stocks[0].s,'B1');
});
test('contrary intraday excursions clip at zero without reflecting or changing raw coordinates',()=>{
 const raw=[40,110,80,120,100];
 assert.deepEqual(raw.map(y=>constrainFlowY(y,100,1)),[40,100,80,100,100]);
 assert.deepEqual(raw.map(y=>constrainFlowY(y,100,-1)),[100,110,100,120,100]);
 assert.deepEqual(raw,[40,110,80,120,100]);
});
test('quoted change determines high-to-low connection order within both sections, regardless of conviction percentile',()=>{const stocks=[{s:'U1',g:'bull',c:1,p:.99},{s:'U3',g:'bull',c:3,p:.1},{s:'B3',g:'bear',c:-3,p:.99},{s:'B1',g:'bear',c:-1,p:.1}];assert.deepEqual(orderFlowLanes(stocks).map(s=>s.s),['U3','U1','B1','B3']);});
