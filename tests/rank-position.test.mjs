import test from 'node:test';
import assert from 'node:assert/strict';
import {createRankPositionHold} from '../public/assets/rank-position.js';
import {createBoardPresentation} from '../public/assets/board-presentation.js';
const stock=(symbol,rank,price=100)=>({symbol,rank,price,direction:'bullish',bars:[{time:rank,close:price}],zone:{low:price-1,high:price+1}});
test('rank-only reservations retain one inspected slot while every stock and its candles update live',()=>{
 const positions=createRankPositionHold(),board=createBoardPresentation(),initial=[stock('A',1),stock('B',2),stock('C',3)];board.update(initial,'session');positions.order('board',initial);positions.focus(['B']);
 const latest=[stock('B',1,110),stock('C',2,120),stock('A',3,130)];assert.equal(board.update(latest,'session'),latest);const displayed=positions.order('board',latest);assert.deepEqual(displayed.map(s=>s.symbol),['C','B','A']);assert.equal(displayed[1],latest[0]);assert.equal(displayed[1].bars[0].close,110);assert.equal(displayed[1].zone.high,111);assert.equal(displayed[0].price,120);assert.equal(displayed[2].price,130);assert.equal(displayed[1].rank,1);assert.equal(positions.pending('B'),true);assert.equal(positions.pending('A'),false);assert.equal(board.state.pending,0);
 assert.equal(positions.focus([]),true);assert.deepEqual(positions.order('board',latest),latest);assert.equal(positions.pending('B'),false);
});
test('no rank change creates no reservation or pause message',()=>{
 const p=createRankPositionHold();p.order('board',[stock('A',1),stock('B',2)]);p.focus(['A']);const live=[stock('B',2,90),stock('A',1,110)];assert.deepEqual(p.order('board',live),live);assert.equal(p.pending('A'),false);assert.equal(p.focus([]),false);
});
test('rank exits retain current data until focus leaves, with bounded cards and automatic membership recovery',()=>{
 const p=createRankPositionHold();p.order('top',[stock('A',1),stock('B',2)],{limit:2});p.focus(['A']);const all=[stock('B',1,101),stock('C',2,102),stock('A',3,103)];const held=p.order('top',all.slice(0,2),{candidates:all,limit:2});assert.deepEqual(held.map(s=>s.symbol),['A','B']);assert.equal(held[0],all[2]);p.focus([]);assert.deepEqual(p.order('top',all.slice(0,2),{candidates:all,limit:2}),all.slice(0,2));
});
test('session/window changes, removed symbols and changed setup sides cannot retain old layout reservations',()=>{
 const p=createRankPositionHold();p.context('day');p.order('board',[stock('A',1),stock('B',2)]);p.focus(['A']);const next=[stock('B',1),stock('A',2)];p.context('hour');assert.deepEqual(p.order('board',next),next);assert.equal(p.pending('A'),false);assert.deepEqual(p.order('board',[next[0]]),[next[0]]);
 const q=createRankPositionHold();q.order('lanes',[stock('A',1),stock('B',2)]);q.focus(['A']);const sides=[stock('B',1),{...stock('A',2),direction:'bearish'}];assert.deepEqual(q.order('lanes',sides),sides);
});
