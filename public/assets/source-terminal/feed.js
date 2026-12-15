import {registerChartSamples} from '../chart-inspection.js';
window.OrderbookChartInspection={register:registerChartSamples};
import {patchMarkup} from '../render-utils.js';
import {rankPositions,rankPositionNote} from '../rank-position.js';
import {istDate,IST_OFFSET_MS,minuteOfDay} from '../exchange-calendar.js';
import {setInspectionReason,resetInspection,enableRankInspection} from '../inspection-state.js';
import {readScoped,saveScoped} from '../account-storage.js';
import {priceCandles} from '../price-candles.js';
import {selectAnalysisWindow} from '../analysis-options.js';
import {nativeTerminal} from '../responsive-terminal.js';
import {rankMovementText} from '../rank-movement.js';
import {setupSignal} from '../setup-signal.js';
import {constrainFlowY,orderFlowLanes} from '../flow-routing.js';
import {flowTimeProject,flowTimeUnproject} from '../flow-projection.js';
import {sessionFlowPath} from '../session-flow.js';
import {rankStocks,aggregateBars,vwapSeries} from '../engine.js';
import {createStockChart,preloadStockCharts} from '../chart-loader.js';
import {layoutChartLabels} from '../chart-labels.js';
const displayText=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
window.addEventListener('keydown',event=>{if(parent!==window&&(event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();event.stopImmediatePropagation();parent.postMessage({type:'orderbook-command'},location.origin);}},{capture:true});
window.OrderbookInspect=setInspectionReason;window.addEventListener('orderbook-layout-change',resetInspection);window.addEventListener('pointerover',event=>{if(parent!==window&&event.pointerType!=='touch'){const target=event.target.closest('[data-nr-stock],[data-k],[data-symbol]');setInspectionReason('pointer',target?.dataset.nrStock||target?.dataset.k||target?.dataset.symbol||null);}},{capture:true});window.addEventListener('pointerout',event=>{if(parent!==window&&(!event.relatedTarget||!document.documentElement.contains(event.relatedTarget)))setInspectionReason('pointer',null);},{capture:true});
window.OB_PEEK=false;window.OB_TERMINAL_ACTIVE=parent===window;
const engineParam=new URLSearchParams(location.search).get('engine')||'orderblock';
nativeTerminal.setEngine?.(engineParam,'SETUP_SCORE');
window.OBF_LOGOS={v:'',m:{}};window.OrderbookNative=nativeTerminal;
let resolveReady,revision='';
const feed=window.OBF_FEED={data:null,etag:'',onUpdate:null,ready:new Promise(r=>resolveReady=r),chart:async symbol=>feed.data?.stocks.find(s=>s.s===symbol)?.x?.k};
let openingDetail=true;try{openingDetail=readScoped('flowProjection','opening-detail')!=='uniform';}catch{}
const projectionButton=document.createElement('button');projectionButton.id='flow-projection';projectionButton.className='flow-projection';document.body.appendChild(projectionButton);
function projectionLabel(){projectionButton.textContent=openingDetail?'Opening detail ↔':'Uniform time ↔';projectionButton.title='Opening detail expands early time without changing prices. Time labels show actual timestamps. Click to switch.';projectionButton.setAttribute('aria-pressed',String(openingDetail));document.documentElement.dataset.flowProjection=openingDetail?'opening-detail':'uniform';}
projectionLabel();projectionButton.onclick=()=>{openingDetail=!openingDetail;projectionLabel();try{saveScoped('flowProjection',openingDetail?'opening-detail':'uniform');}catch{}window.dispatchEvent(new Event('resize'));};
const charts=new Map();
window.OrderbookUI={patchMarkup,rankPositions,rankPositionNote,priceCandles,rankMovementText,setupSignal,constrainFlowY,orderFlowLanes,timeProject:f=>flowTimeProject(f,openingDetail),timeUnproject:f=>flowTimeUnproject(f,openingDetail),flowPath:(bars,steps,flow)=>flow?sessionFlowPath(flow.times.map((time,i)=>({time,close:flow.closes[i],open:flow.baseline})),steps,flow.baseline):sessionFlowPath(bars,steps),layoutLabels:layoutChartLabels,openDetail(symbol){parent.postMessage({type:'orderbook-open-stock',symbol},location.origin);},detailButton(parentNode,stock){if(!stock)return;parentNode.dataset.symbol=stock.symbol;if(parentNode.id!=='inspector'){const button=document.createElement('button');button.type='button';button.className='open-stock-detail';button.textContent='Open detailed view ↗';button.onclick=e=>{e.stopPropagation();window.OrderbookUI.openDetail(stock.symbol);};parentNode.appendChild(button);return;}parentNode.tabIndex=0;parentNode.setAttribute('role','link');parentNode.setAttribute('aria-label','Open '+stock.symbol+' details');parentNode.onclick=e=>{e.stopPropagation();window.OrderbookUI.openDetail(stock.symbol);};parentNode.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();window.OrderbookUI.openDetail(stock.symbol);}};}};
window.addEventListener('orderbook-theme-painted',()=>{for(const [box,chart]of charts){if(box.isConnected&&box._stock)chart.update(box._stock,{timeframe:5,showVWAP:true,showZones:true,showVolume:false});if(box.isConnected)chart.flush();}});

window.OrderbookTV={render(box,stock){box._stock=stock;let controller=charts.get(box);if(!controller){controller=createStockChart(box);charts.set(box,controller);}controller.update(stock,{timeframe:5,showVWAP:true,showZones:true,showVolume:false});}};
new MutationObserver(()=>{for(const [box,chart] of charts)if(!box.isConnected){chart.remove();charts.delete(box);}}).observe(document.body,{childList:true,subtree:true});
function tape(s){
 const bars=aggregateBars(s.bars,5),vw=vwapSeries(bars),at=time=>{const i=bars.findIndex(b=>b.time>=time);return i<0?Math.max(0,bars.length-1):i;};
 const levels=z=>{const sign=s.direction==='bullish'?1:-1,E=sign>0?z.high:z.low,risk=Math.abs(z.high-z.low)+s.atr*.15,SL=E-sign*risk;return {s:at(z.confirmedTime??z.formedTime??z.time),b:at(z.time),zl:z.low,zh:z.high,el:E,eh:E,E,SL,T1:E+sign*risk*2,T2:E+sign*risk*3.5};};
 const hist=s.zones.map(levels);if(s.zone){const current=levels(s.zone);Object.assign(current,{E:s.zoneLevel,el:s.zoneLevel,eh:s.zoneLevel,SL:s.stop,T1:s.target1,T2:s.target2});hist.push(current);}
 hist.sort((a,b)=>a.s-b.s);
 return {o:bars.map(b=>b.open),h:bars.map(b=>b.high),l:bars.map(b=>b.low),c:bars.map(b=>b.close),v:bars.map(b=>b.volume),w:vw,hist,b:s.zone?at(s.zone.time):-1,g:s.zone?at(s.zone.time):-1,u:s.zone?at(s.zone.formedTime??s.zone.time):-1,iv:5};
}
function convert(stocks,status){
 const ranked=stocks.map(s=>({...s,name:displayText(s.name),sector:displayText(s.sector)})),sectors=new Map(),last=Math.max(...stocks.map(s=>s.lastCandleAt??s.bars.at(-1).time)),day=stocks[0].sessionDate||istDate(last);
 const now=new Date(last+IST_OFFSET_MS),clock=now.toISOString().slice(11,19),elapsed=Math.max(1,minuteOfDay(last)-555+1);
 const data=ranked.map(s=>{
  const sector=sectors.get(s.sector)||{sec:s.sector,chg:0,n:0,up:0};sector.chg+=(s.price/s.bars[0].open-1)*100;sector.n++;sector.up+=s.change>=0;sectors.set(s.sector,sector);
  return {s:s.symbol,n:s.name,sec:s.sector,g:s.direction==='bullish'?'bull':'bear',p:s.percentile/100,c:s.change,l:s.price,o:s.previousClose,cp:s.changeValue,w:s.relativeVolume||1,top:s.leader||!s.choppy&&s.rank>0&&s.rank<=20,local:s,x:s.zone?{z:[s.zone.low,s.zone.high],e:[s.zoneLevel,s.zoneLevel,s.zoneLevel],sl:s.stop,t:[s.target1,s.target2],op:[s.target2,s.target2],a:s.atr,hl:[s.high,s.low],vw:s.vwap,k:tape(s)}:null};
 });
 return {meta:{status:status?.session?.state==='recorded'?'recorded':status?.marketHours?'live':'closed',clock,session:status?.session,closeMinute:stocks[0]?.calendarSession?.close??930,open:stocks[0]?.calendarSession?.open!=null?String(Math.floor(stocks[0].calendarSession.open/60)).padStart(2,'0')+':'+String(stocks[0].calendarSession.open%60).padStart(2,'0'):'09:15',el:Math.max(1,elapsed-(stocks[0]?.calendarSession?.open??555)+555),generated_at_ist:day+'T'+clock},stocks:data,sectors:[...sectors.values()].map(s=>({...s,adv:s.up,chg:s.chg/s.n}))};
}
function accept(stocks,status,key){
 if(!stocks?.length)return;rankPositions.context([key.split('-')[0],stocks[0]?.sessionDate,stocks[0]?.analysis?.window].join('|'));if(key===revision){if(nativeTerminal.active)nativeTerminal.render(feed.raw,feed.data.meta);return;}stocks=stocks.map(stock=>{if(stock.historyState==='summary'||stock.flow!==undefined)return stock;const selection=selectAnalysisWindow(stock,stock.analysis?.window||'day',stock.analysis?.end?stock.analysis.end-60000:stock.bars.at(-1).time);return {...stock,flow:selection.available?{start:selection.start,baseline:selection.baseline,times:selection.bars.map(b=>b.time),closes:selection.bars.map(b=>b.close)}:null};});const first=!feed.data;revision=key;feed.raw=stocks;feed.status=status;feed.data=convert(stocks,status);feed.data.meta.dataSource=key.startsWith('sample-')?'SYNTHETIC SAMPLE':key.startsWith('import-')?'IMPORTED CANDLES':key.startsWith('recording-')?'RECORDED YAHOO SNAPSHOT':(status?.provider?.provider?.name||'Yahoo Finance').toUpperCase();nativeTerminal.render(stocks,feed.data.meta);feed.etag=key;feed.at=Date.now();document.querySelector('#sourceNotice').textContent=(key.startsWith('sample-')?'Synthetic sample':key.startsWith('import-')?'Imported candles':'Yahoo Finance')+(status?.coverage?' · F&O '+status.coverage.available+'/'+status.coverage.eligible+(status.coverage.complete?' complete':' PARTIAL'):'')+' · '+feed.data.meta.generated_at_ist.slice(0,10)+' '+feed.data.meta.clock+' IST · Flow: % from open (clipped at zero by setup side) · cards: % vs previous close · sectors: mean % from open · estimated profiles';
 if(first)resolveReady();else if(feed.onUpdate&&!nativeTerminal.active)feed.onUpdate(feed.data);
}
let pendingMarket=null,legacyRenderer;
async function ensureRenderer(){if(nativeTerminal.active){nativeTerminal.render(feed.raw||[],feed.data?.meta||feed.preview?.meta);window.dispatchEvent(new Event('orderbook-layout-change'));return;}nativeTerminal.dispose();legacyRenderer??=import('./renderer.js').catch(error=>{legacyRenderer=null;throw error;});await legacyRenderer;window.dispatchEvent(new Event('orderbook-layout-change'));}

window.addEventListener('message',e=>{if(e.origin!==location.origin||e.source!==parent)return;if(e.data?.type==='orderbook-engine'){nativeTerminal.setEngine?.(e.data.engine||'orderblock',e.data.sort||e.data.filter||'SETUP_SCORE');return;}if(e.data?.type==='orderbook-rank-hold-setting')enableRankInspection(e.data.enabled);if(e.data?.type==='orderbook-clear-inspection'){window.dispatchEvent(new Event('orderbook-clear-preview'));resetInspection();}if(e.data?.type==='orderbook-options'){const was=nativeTerminal.active;nativeTerminal.setOptions(e.data.options);if(was!==nativeTerminal.active)ensureRenderer().catch(error=>console.error(error));}if(e.data?.type==='orderbook-board-summary'&&nativeTerminal.active&&!feed.data&&e.data.key!==revision){feed.raw=e.data.stocks;feed.preview=convert(e.data.stocks,e.data.status);nativeTerminal.render(feed.raw,feed.preview.meta);}if(e.data?.type==='orderbook-visibility'){window.OB_TERMINAL_ACTIVE=!!e.data.visible;if(e.data.visible&&nativeTerminal.active&&feed.raw?.length)nativeTerminal.render(feed.raw,feed.data?.meta||feed.preview?.meta);document.dispatchEvent(new Event('visibilitychange'));}if(e.data?.type==='orderbook-preload-charts')preloadStockCharts().catch(()=>{});if(e.data?.type==='orderbook-status'&&feed.data){feed.data.meta.status=e.data.status.marketHours?'live':'closed';feed.data.meta.session=e.data.status.session;}if(e.data?.type==='orderbook-market')accept(e.data.stocks,e.data.status,e.data.key);if(e.data?.type==='orderbook-market-start')pendingMarket={key:e.data.key,status:e.data.status,stocks:[]};if(e.data?.type==='orderbook-market-append'&&pendingMarket?.key===e.data.key&&Array.isArray(e.data.stocks))pendingMarket.stocks.push(...e.data.stocks);if(e.data?.type==='orderbook-market-finish'&&pendingMarket?.key===e.data.key){const complete=pendingMarket;pendingMarket=null;accept(complete.stocks,complete.status,complete.key);}});
feed.load=async()=>{try{const response=await fetch('/api/market/board'),board=await response.json();if(!response.ok)return;const flow=await fetch('/api/market/flow?'+new URLSearchParams({token:board.token,window:'day'})).then(r=>r.json());accept(board.stocks.map(s=>({...s,...flow.stocks[s.symbol]})),board.status,'yahoo-'+board.revision);}catch{}};
if(!nativeTerminal.active)await ensureRenderer();
window.OrderbookTerminalReady=true;
parent.postMessage({type:'orderbook-terminal-ready'},location.origin);
if(parent===window)await feed.load();

function warmPreviewOnIntent(event){if(!event.target.closest('#tickets,#tiles'))return;document.removeEventListener('pointerover',warmPreviewOnIntent);preloadStockCharts().catch(()=>{});}
document.addEventListener('pointerover',warmPreviewOnIntent,{passive:true});

window.OrderbookTerminalFocus=function(active){const changed=document.documentElement.classList.contains('terminal-focus-active')!==!!active;document.documentElement.classList.toggle('terminal-focus-active',!!active);if(changed){window.dispatchEvent(new Event('orderbook-focus-change'));window.dispatchEvent(new Event('resize'));}};
window.addEventListener('message',event=>{if(event.origin===location.origin&&event.source===parent&&event.data?.type==='orderbook-terminal-focus')window.OrderbookTerminalFocus(event.data.active);});
window.addEventListener('keydown',event=>{if(event.key==='Escape'&&document.documentElement.classList.contains('terminal-focus-active')&&parent!==window)parent.postMessage({type:'orderbook-exit-focus'},location.origin);});
try{if(parent!==window)window.OrderbookTerminalFocus(parent.document.body.classList.contains('terminal-focused'));}catch{}
