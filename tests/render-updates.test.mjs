import test from 'node:test';
import assert from 'node:assert/strict';
import {seriesUpdateStart} from '../public/assets/render-utils.js';
const bar=(time,close=101)=>({time,open:100,high:103,low:99,close,volume:20});
test('chart tail updates accept last-candle corrections and newly appended candles',()=>{
 const previous=[bar(1),bar(2)];
 assert.equal(seriesUpdateStart(previous,[bar(1),bar(2,102)]),1);
 assert.equal(seriesUpdateStart(previous,[bar(1),bar(2),bar(3)]),1);
});
test('history corrections, shortened sessions and shifted timestamps require a full series reset',()=>{
 const previous=[bar(1),bar(2)];
 for(const next of [[bar(1,102),bar(2)],[bar(2)],[bar(1),bar(3)]])assert.equal(seriesUpdateStart(previous,next),null);
 assert.equal(seriesUpdateStart([],previous),null);
});
