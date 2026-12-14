import test from 'node:test';import assert from 'node:assert/strict';
import {priceCandles} from '../public/assets/price-candles.js';
test('an unconfirmed card plots actual candles without structural price levels',()=>{
 const bars=[{open:100,high:103,low:99,close:102,volume:10},{open:102,high:104,low:100,close:101,volume:20}],plot=priceCandles({bars},{width:240,height:80});assert.ok(plot.pmin<99&&plot.pmax>104);assert.equal((plot.markup.match(/<rect/g)||[]).length,2);assert.match(plot.markup,/Awaiting OB/);assert.match(plot.markup,/>101\.00<\/text>/);assert.doesNotMatch(plot.markup,/NaN|Infinity|R:R|STOP|TARGET|class="zone/);
});
test('a flat zero-volume candle still has a finite honest chart range',()=>{
 const plot=priceCandles({bars:[{open:100,high:100,low:100,close:100,volume:0}]},{width:160,height:44});assert.ok(Number.isFinite(plot.pmin)&&Number.isFinite(plot.pmax)&&plot.pmax>plot.pmin);assert.doesNotMatch(plot.markup,/NaN|Infinity/);assert.match(plot.markup,/>100\.00<\/text>/);
});
