import test from 'node:test';
import assert from 'node:assert/strict';
import {calculateConviction,explainRanking} from '../public/assets/conviction.js';
import {analyzeStock,importMarketData} from '../public/assets/engine.js';
import {createDetailNavigation,detailNavigationState} from '../public/assets/detail-navigation.js';
import {summarizeSectors,rankSectors,sectorMetricValue} from '../public/assets/sector-summary.js';

test('conviction contributions match the existing weighted score on usable volume',()=>{
 for(const efficiency of [0,.18,.45,.8,1])for(const normalizedMove of [0,1,4,9,18])for(const alignment of [false,true])for(const relativeVolume of [0,.5,1,2,5]){
  const result=calculateConviction({efficiency,normalizedMove,alignment,relativeVolume,choppy:false});
  const strength=Math.min(1,efficiency*.65+Math.min(normalizedMove/9,1)*.25+(alignment?.1:0));
  assert.equal(result.score,Math.round(Math.min(99,strength*88+Math.min(relativeVolume,2)*6)));
  assert(Math.abs(result.components.reduce((sum,p)=>sum+p.points,0)-result.rawScore)<1e-10);
 }
});
test('choppiness overrides even maximum conviction and the cap is explicit',()=>{
 const input={efficiency:1,normalizedMove:10,alignment:true,relativeVolume:3};
 const normal=calculateConviction({...input,choppy:false}),choppy=calculateConviction({...input,choppy:true});
 assert.equal(normal.rawScore,100);assert.equal(normal.score,99);assert.equal(choppy.score,0);assert.equal(choppy.rawScore,100);
});
const start=Date.parse('2026-11-27T09:15:00+05:30');
const stock=(volume=100)=>({symbol:'TEST',sector:'TEST',previousClose:100,averageDailyMove:3,bars:Array.from({length:90},(_,i)=>({time:start+i*60000,open:100+i*.1,close:100+i*.1+.05,low:100+i*.1-.03,high:100+i*.1+.08,volume}))});
test('missing volume cannot award VWAP points or report volume agreement',()=>{
 const result=analyzeStock(stock(0)),parts=result.conviction.components;
 assert.equal(parts.find(p=>p.id==='vwap').available,false);assert.equal(parts.find(p=>p.id==='vwap').points,0);assert.equal(parts.find(p=>p.id==='volume').points,0);
 const checks=explainRanking(result,[result]).checks;
 assert.equal(checks.find(c=>c.id==='vwap').pass,null);assert.equal(checks.find(c=>c.id==='volume').pass,null);assert.equal(checks.find(c=>c.id==='oi').pass,null);
});
test('event confirmation remains unknown when an import omitted its event flag',()=>{
 const input=stock();const omitted=importMarketData(JSON.stringify([input]),'test.json')[0];
 const explicit=importMarketData(JSON.stringify([{...input,eventRisk:false}]),'test.json')[0];
 assert.equal(explainRanking(analyzeStock(omitted)).checks.find(c=>c.id==='event').pass,null);
 assert.equal(explainRanking(analyzeStock(explicit)).checks.find(c=>c.id==='event').pass,true);
});
test('legacy Yahoo no-event flags cannot masquerade as verified event evidence',()=>{
 const yahoo=analyzeStock({...stock(),source:'yahoo',eventRisk:false});
 assert.equal(explainRanking(yahoo).checks.find(c=>c.id==='event').pass,null);
});
test('pick explanations distinguish missing structure, event exclusion and sector allowance',()=>{
 const base={...analyzeStock(stock()),choppy:false,zone:null,pick:false};
 assert.match(explainRanking(base).selection,/No active order block/);
 assert.match(explainRanking({...base,eventRisk:true}).selection,/event-risk/);
 const candidate={...base,zone:{low:100,high:101}};
 assert.match(explainRanking(candidate,[{...candidate,pick:true},{...candidate,pick:true}]).selection,/sector allowance/);
 assert.match(explainRanking({...candidate,pick:true}).selection,/Selected/);
});
test('detail navigation follows the supplied order, removes duplicates, and stops at boundaries',()=>{
 const stocks=['A','B','C','D'].map(symbol=>({symbol}));
 const context=createDetailNavigation(stocks,'B',{symbols:['C','B','B','MISSING','A'],label:'Sector · TEST'});
 assert.deepEqual(context.symbols,['C','B','A']);assert.equal(detailNavigationState(context,stocks,'B').next,'A');
 assert.equal(detailNavigationState(context,stocks,'C').previous,null);assert.equal(detailNavigationState(context,stocks,'A').next,null);
 assert.equal(detailNavigationState(context,stocks,'B').label,'Sector · TEST');
});
test('a refreshed ranking cannot reorder an open detail and removed symbols are skipped',()=>{
 const stocks=['A','B','C'].map(symbol=>({symbol})),context=createDetailNavigation(stocks,'A');
 const next=detailNavigationState(context,[{symbol:'C'},{symbol:'A'}],'A');
 assert.deepEqual(next.symbols,['A','C']);assert.equal(next.next,'C');assert.deepEqual(context.symbols,['A','B','C']);
 assert.equal(detailNavigationState(context,stocks,'REMOVED').next,null);
});
test('opening a search result outside a supplied subset still produces a valid detail context',()=>{
 const context=createDetailNavigation([{symbol:'A'},{symbol:'B'}],'B',{symbols:['A']});
 assert.deepEqual(context.symbols,['B','A']);
});
test('sector median resists an outlier without changing majority breadth',()=>{
 const sectors=summarizeSectors([...[1,1,-12].map((change,i)=>({symbol:'A'+i,sector:'A',change})),{symbol:'B',sector:'B',change:.5}]);
 assert.equal(sectors[0].name,'B');assert.equal(rankSectors(sectors,'median')[0].name,'A');
 const a=sectors.find(s=>s.name==='A');assert.equal(a.median,1);assert.equal(a.direction,'UP');assert.equal(a.count,3);
});
test('unmeasured sector members neither vote nor become zero returns; unknown metrics sort last',()=>{
 const sectors=summarizeSectors([{symbol:'A',sector:'A',change:2},{symbol:'B',sector:'A',change:null},{symbol:'C',sector:'EMPTY',change:NaN},{symbol:'D',sector:'DOWN',change:-3}]);
 const a=sectors.find(s=>s.name==='A'),empty=sectors.find(s=>s.name==='EMPTY');
 assert.equal(a.change,2);assert.equal(a.median,2);assert.equal(a.up,1);assert.equal(a.flat,0);assert.equal(a.unknown,1);
 assert.equal(empty.change,null);assert.equal(empty.direction,'NEUTRAL');assert.equal(sectors.at(-1).name,'EMPTY');assert.equal(sectorMetricValue(empty,'median'),null);
});
test('even-sized sectors use the midpoint median and strength uses only valid baselines',()=>{
 const [sector]=summarizeSectors([1,2,3,10].map((change,i)=>({symbol:'S'+i,sector:'S',change,directionalStrength:i===0?.5:null})));
 assert.equal(sector.median,2.5);assert.equal(sector.strength,.5);assert.equal(sector.strengthCount,1);
});
