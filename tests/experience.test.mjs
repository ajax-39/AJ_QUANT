import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {Accounts} from '../server/accounts.mjs';
import {CredentialStore} from '../server/credential-store.mjs';
import {checkKotakConnection} from '../server/kotak-diagnostics.mjs';
import {InsightStore} from '../server/insight-store.mjs';
import {quietTime} from '../server/user-alerts.mjs';
import {defaultExperience,validateExperience} from '../public/assets/experience-state.js';
import {createBoardPresentation} from '../public/assets/board-presentation.js';
import {marketChanges,summarizeMarketRow,alertTransition} from '../public/assets/market-events.js';
import {calculateChartIndicators} from '../public/assets/chart-indicators.js';
import {stockFreshness} from '../public/assets/stock-freshness.js';
import {createInspectionState} from '../public/assets/inspection-state.js';
const at=Date.parse('2026-11-30T10:00:00+05:30');
test('inspection reasons keep an open preview held when its pointer leaves and reset on layout changes',()=>{
 const events=[],inspection=createInspectionState(value=>events.push(value));inspection.set('pointer','ALPHA');inspection.set('phone-sheet','ALPHA');inspection.set('pointer',null);assert.deepEqual(events,[['ALPHA']]);inspection.set('phone-sheet',null);assert.deepEqual(events,[['ALPHA'],[]]);inspection.set('modern-popup','BETA');inspection.reset();inspection.reset();assert.deepEqual(events,[['ALPHA'],[],['BETA'],[]]);
});
const row=(extra={})=>({symbol:'ALPHA',source:'yahoo',sessionDate:'2026-11-30',price:99,rank:12,direction:'bullish',lastCandleAt:at,analysis:{available:true},bars:[{time:at}],zones:[],...extra});
async function temporary(fn){const directory=await mkdtemp(path.join(os.tmpdir(),'orderblock-ux-'));try{return await fn(directory);}finally{assert.equal(path.dirname(directory),path.resolve(os.tmpdir()));assert.match(path.basename(directory),/^orderblock-ux-/);await rm(directory,{recursive:true,force:true});}}
test('experience validation preserves canonical saved views and rejects malformed account content',()=>{
 const state=defaultExperience();state.views=[{id:'v1',name:'Banks',options:{layout:'responsive',window:'15m',focusSymbol:'M&M'},filters:{sector:'BANK'}}];assert.equal(validateExperience(state).views[0].options.focusSymbol,'M&M');
 for(const value of [{unknown:true},{compareSymbols:['INVALID/SYMBOL']},{alertRules:[{id:'r',symbol:'ALPHA',type:'rank-above',value:1.5,enabled:true}]},{chartIndicators:{structure:true}}])assert.throws(()=>validateExperience({...defaultExperience(),...value}));
});
test('only an explicit manual freeze holds board data; unfreezing applies latest automatically',()=>{
 const presentation=createBoardPresentation(),first=[row()],next=[row({rank:1,lastCandleAt:at+60000})];assert.equal(presentation.update(first,'today',{boardToken:'original'}),first);presentation.freeze(true);assert.equal(presentation.update(next,'today',{boardToken:'updated'}),first);assert.equal(presentation.metadata.boardToken,'original');assert.equal(presentation.freeze(false),next);assert.equal(presentation.update(next,'today',{boardToken:'updated'}),next);assert.equal(presentation.metadata.boardToken,'updated');presentation.freeze(true);const tomorrow=[row({sessionDate:'2026-12-01'})];assert.equal(presentation.update(tomorrow,'tomorrow'),tomorrow);assert.equal(presentation.state.manual,false);
});
test('market changes have genuine baselines and session boundaries; alert arming is not retroactive',()=>{
 const first=row(),next=row({rank:2,lastCandleAt:at+60000,price:101});assert.deepEqual(marketChanges([], [first]),[]);const events=marketChanges([summarizeMarketRow(first)],[next],{observedAt:at+120000});assert.ok(events.some(e=>e.type==='top-ten'));assert.ok(events.some(e=>e.type==='rank-change'));assert.deepEqual(marketChanges([summarizeMarketRow(first)],[{...next,sessionDate:'2026-12-01'}]),[]);
 const rule={type:'price-above',value:100};const armed=alertTransition(rule,first);assert.equal(armed.fire,false);const fired=alertTransition(rule,next,armed.next);assert.equal(fired.fire,true);assert.equal(alertTransition(rule,next,fired.next).fire,false);assert.equal(alertTransition(rule,{...next,sessionDate:'2026-12-01'},fired.next).fire,false);
});
test('persisted changes survive restart without duplicate events or fabricated first-scan history',()=>temporary(async directory=>{
 const store=new InsightStore(directory);await store.observe([row()],'one',at);assert.equal((await store.list()).items.length,0);await store.observe([row({rank:1,lastCandleAt:at+60000})],'two',at+120000);const expected=(await store.list()).items;assert.ok(expected.length);const reopened=new InsightStore(directory);await reopened.observe([row({rank:1,lastCandleAt:at+60000})],'two',at+180000);assert.deepEqual((await reopened.list()).items,expected);
}));
test('provider policies distinguish default, per-user allow/block and administrator access',()=>temporary(async directory=>{
 const accounts=new Accounts(directory);try{const password='An isolated test password 2026';const admin=await accounts.createPasswordUser({username:'admin',password,role:'admin'}),user=await accounts.createPasswordUser({username:'trader',password});assert.equal(accounts.providerAccess(user).allowed,false);assert.equal(accounts.providerAccess(admin).allowed,true);accounts.setProviderAccess(admin.id,{userId:user.id,mode:'allow'});assert.equal(accounts.providerAccess(user).allowed,true);accounts.setProviderAccess(admin.id,{defaultAllowed:true});accounts.setProviderAccess(admin.id,{userId:user.id,mode:'deny'});assert.equal(accounts.providerAccess(user).allowed,false);accounts.setProviderAccess(admin.id,{userId:user.id,mode:'inherit'});assert.equal(accounts.providerAccess(user).allowed,true);accounts.deleteUser(admin.id,user.id);assert.equal(accounts.all('SELECT * FROM provider_user_access').length,0);}finally{accounts.close();}
}));
test('private alerts deduplicate and clear prohibited Kotak evidence after permission revocation',()=>temporary(async directory=>{
 let now=at+60000;const accounts=new Accounts(directory,{now:()=>now});try{const user=await accounts.createPasswordUser({username:'trader',password:'An isolated test password 2026'}),other=await accounts.createPasswordUser({username:'other',password:'Another private test password'});const ux=defaultExperience();ux.alertRules=[{id:'price-rule',symbol:'ALPHA',type:'price-above',value:100,enabled:true}];accounts.saveWorkspace(user.id,0,{ux});const status={marketHours:true,serverTime:now};accounts.observeMarket([row()],status);now+=60000;accounts.observeMarket([row({price:101,lastCandleAt:at+60000})],{...status,serverTime:now});assert.equal(accounts.alertHistory(user.id).items.length,1);accounts.observeMarket([row({price:101,lastCandleAt:at+60000})],{...status,serverTime:now});assert.equal(accounts.alertHistory(user.id).items.length,1);assert.equal(accounts.alertHistory(other.id).items.length,0);accounts.setProviderAccess(null,{userId:user.id,mode:'allow'});now+=60000;accounts.observeMarket([row({source:'kotak-neo',lastCandleAt:now-60000})],{...status,serverTime:now});now+=60000;accounts.observeMarket([row({source:'kotak-neo',price:101,lastCandleAt:now-60000})],{...status,serverTime:now});assert.equal(accounts.alertHistory(user.id).items.length,2);accounts.setProviderAccess(null,{userId:user.id,mode:'deny'});assert.equal(accounts.alertHistory(user.id).items.length,1);}finally{accounts.close();}
}));
test('quiet hours and per-stock freshness use IST and preserve imported/sample provenance',()=>{
 const preferences={quietStart:'22:00',quietEnd:'08:00'};assert.equal(quietTime(preferences,Date.parse('2026-11-30T23:00:00+05:30')),true);assert.equal(quietTime(preferences,at),false);assert.equal(stockFreshness(row(),{marketHours:true,serverTime:at+60000}).state,'fresh');assert.equal(stockFreshness(row(),{marketHours:true,serverTime:at+5*60000}).state,'delayed');assert.equal(stockFreshness(row(),{session:{state:'sample'}}).label,'Sample');assert.equal(stockFreshness(row(),{session:{state:'import'}}).label,'Imported');
});
test('indicator confirmation excludes incomplete candles, unavailable volume and future pivot knowledge',()=>{
 const bars=Array.from({length:25},(_,i)=>({time:at+i*300000,open:100,close:101,high:i===2?110:102,low:99,volume:100}));const before=calculateChartIndicators(bars,5,at+4*300000);assert.equal(before.pivots.length,0);const after=calculateChartIndicators(bars,5,at+5*300000);assert.ok(after.pivots.some(p=>p.time===bars[2].time&&p.knownAt===at+5*300000));const missing=calculateChartIndicators(bars.map(b=>({...b,volume:null})),5);assert.equal(missing.volumeAvailable,false);assert.equal(missing.relativeVolume.length,0);
});
test('connection diagnostics never equate stored-token presence with validated authentication',()=>temporary(async directory=>{
 const credentials=new CredentialStore(directory);const absent=await checkKotakConnection(credentials);assert.equal(absent.state,'not-configured');await credentials.save('fixture-consumer-key-not-real');const configured=await checkKotakConnection(credentials);assert.equal(configured.configured,true);assert.equal(configured.tokenValidated,false);assert.equal(configured.connected,false);assert.equal(configured.networkAttempted,false);assert.equal(JSON.stringify(configured).includes('fixture-consumer-key-not-real'),false);
}));
