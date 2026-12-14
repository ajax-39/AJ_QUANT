import test from 'node:test';import assert from 'node:assert/strict';
import {summarizeSectors,visibleSectors} from '../public/assets/sector-summary.js';
test('sector direction follows constituent majority even when average change disagrees; flat shares do not vote',()=>{
 const stocks=[...[-9,1,1,0].map((change,i)=>({symbol:'U'+i,sector:'UP-majority',change})),...[9,-1,-1,0].map((change,i)=>({symbol:'D'+i,sector:'DOWN-majority',change})),...[-1,1,0].map((change,i)=>({symbol:'T'+i,sector:'Tied',change}))];
 const result=summarizeSectors(stocks);assert.deepEqual(result.map(s=>s.direction),['DOWN','NEUTRAL','UP']);const up=result.find(s=>s.name==='UP-majority');assert.equal(up.up,2);assert.equal(up.down,1);assert.equal(up.flat,1);assert.deepEqual(up.members.map(s=>s.change),[-9,0,1,1]);
});
test('compact sectors show strongest three then weakest three; full view stays descending',()=>{const stocks=Array.from({length:10},(_,i)=>({symbol:'S'+i,sector:'Sector'+i,change:i})),sectors=summarizeSectors(stocks);assert.deepEqual(visibleSectors(sectors,false).map(s=>s.change),[9,8,7,2,1,0]);assert.deepEqual(visibleSectors(sectors,true).map(s=>s.change),[9,8,7,6,5,4,3,2,1,0]);assert.equal(visibleSectors(sectors.slice(0,4),false).length,4);});
