import test from 'node:test';
import assert from 'node:assert/strict';
import {marketPageState} from '../public/assets/loading-ui.js';

test('a populated board stays usable during refreshes and provider errors',()=>{
 assert.equal(marketPageState({hasSnapshot:true,initialLoading:true,error:'Provider offline',status:{refreshing:true}}),'ready');
});
test('first download, first scan and worker analysis keep empty boards pending',()=>{
 assert.equal(marketPageState({initialLoading:true,status:{available:218}}),'loading');
 assert.equal(marketPageState({initialLoading:false,status:{refreshing:true,available:0}}),'loading');
 assert.equal(marketPageState({analyzing:true,status:{available:218}}),'loading');
});
test('a completed empty scan settles as unavailable instead of an endless skeleton',()=>{
 assert.equal(marketPageState({initialLoading:true,status:{finishedAt:123,refreshing:false,available:0}}),'unavailable');
});
test('transport failures settle even if overview metadata says candles exist',()=>{
 assert.equal(marketPageState({initialLoading:true,error:'Download failed',status:{available:218}}),'unavailable');
});
test('retrying an empty scan returns to loading while its refresh runs',()=>{
 assert.equal(marketPageState({status:{finishedAt:123,refreshing:true,available:0}}),'loading');
 assert.equal(marketPageState({initialLoading:false,status:{refreshing:false,available:0}}),'unavailable');
});
