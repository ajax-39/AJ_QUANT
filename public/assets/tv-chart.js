import {IndicatorPrimitive} from './indicator-primitive.js';
import {seriesUpdateStart} from './render-utils.js';
import {formatNumber} from './format.js';
import {createChart,CandlestickSeries,LineSeries,HistogramSeries,LineStyle,ColorType,CrosshairMode,createSeriesMarkers} from './vendor/lightweight-charts-5.3.0.mjs';
import {aggregateBars,vwapSeries} from './engine.js';
import {layoutChartLabels} from './chart-labels.js';
import {displayedOrderBlocks} from './order-block-display.js';
import {detectSmcObHits,computeTraditionalPivotLevels} from './smc-ob.js';

const IST_SECONDS=19800;
export const chartTime=milliseconds=>Math.floor(milliseconds/1000)+IST_SECONDS;
const number=value=>formatNumber(value);
function istMinuteOfDay(ms){const d=new Date(ms+19800000);return d.getUTCHours()*60+d.getUTCMinutes();}
function computeOrbRanges(rawBars){
  let h30=null,l30=null,h1h=null,l1h=null;
  for(const b of rawBars||[]){
    if(!Number.isFinite(b?.time)||!Number.isFinite(b?.high)||!Number.isFinite(b?.low))continue;
    const mod=istMinuteOfDay(b.time);
    if(mod>=555&&mod<585){h30=h30==null?b.high:Math.max(h30,b.high);l30=l30==null?b.low:Math.min(l30,b.low);}
    if(mod>=555&&mod<615){h1h=h1h==null?b.high:Math.max(h1h,b.high);l1h=l1h==null?b.low:Math.min(l1h,b.low);}
  }
  return {h30,l30,h1h,l1h};
}
function computeVolDeltaBars(bars1m,tfMinutes){
  if(!Array.isArray(bars1m)||!bars1m.length)return [];
  if(tfMinutes<=1){
    let lastDir=1,prevC=bars1m[0].open;
    return bars1m.map(b=>{
      const rng=b.high-b.low;
      const ratio=rng>0?(2*b.close-b.high-b.low)/rng:(b.close>b.open?1:b.close<b.open?-1:b.close>prevC?1:b.close<prevC?-1:lastDir);
      if(ratio!==0)lastDir=ratio>=0?1:-1;
      prevC=b.close;
      const dc=(b.volume||0)*ratio;
      return {time:chartTime(b.time),open:0,high:Math.max(0,dc),low:Math.min(0,dc),close:dc};
    });
  }
  const anchor=bars1m[0].time||0,tfMs=tfMinutes*60000,groups=new Map();
  let lastDir=1,prevC=bars1m[0].open;
  for(const b of bars1m){
    const key=Math.floor((b.time-anchor)/tfMs);
    const dir=b.close>b.open?1:b.close<b.open?-1:b.close>prevC?1:b.close<prevC?-1:lastDir;
    lastDir=dir;prevC=b.close;
    const sv=(b.volume||0)*dir;
    let g=groups.get(key);
    if(!g){g={time:chartTime(b.time),open:0,high:Math.max(0,sv),low:Math.min(0,sv),close:sv};groups.set(key,g);}
    else{g.close+=sv;if(g.close>g.high)g.high=g.close;if(g.close<g.low)g.low=g.close;}
  }
  return [...groups.values()];
}
function colors(){const light=document.documentElement.dataset.theme==='light';return {light,background:light?'#ffffff':'#000000',text:light?'#5b687a':'#848e9c',grid:light?'#e9edf1':'#000000',green:'#089981',red:'#f23645',grey:light?'#8794a1':'#657384',gold:light?'#ab7300':'#ffc345',white:light?'#182b35':'#e4f8ef',blue:light?'#5277bf':'#5f86c1'};}

class SetupPrimitive{
  constructor(){this.stock=null;this.bars=[];this.shown=true;this.showLevels=true;this.filterObBySide=false;this.showPivots=false;this.optionLevels=[];this.views=[{zOrder:()=> 'bottom',renderer:()=>({draw:target=>this.draw(target,false)})},{zOrder:()=> 'top',renderer:()=>({draw:target=>this.draw(target,true)})}];}
  attached({chart,series,requestUpdate}){this.chart=chart;this.series=series;this.requestUpdate=requestUpdate;}
  detached(){this.chart=null;this.series=null;this.requestUpdate=null;}
  paneViews(){return this.views;}
  autoscaleInfo(){
    if(!this.stock)return null;
    const s=this.stock,levels=[...(this.shown&&this.showLevels&&s.zone?[s.zone.low,s.zone.high,s.zoneLevel,s.stop,s.target1,s.target2,...s.ladder.map(l=>l.price)]:[]),...this.optionLevels.map(l=>l.price)].filter(Number.isFinite);
    return levels.length?{priceRange:{minValue:Math.min(...levels),maxValue:Math.max(...levels)}}:null;
  }
  update(stock,bars,shown,optionLevels=[],showLevels=true,filterObBySide=false,showPivots=false){this.stock=stock;this.bars=bars;this.shown=shown;this.showLevels=showLevels;this.filterObBySide=filterObBySide;this.showPivots=showPivots;this.optionLevels=optionLevels;this.requestUpdate?.();}
  x(time){
    if(!this.chart||!this.bars.length)return null;
    const ts=chartTime(time),bars=this.bars;
    const scale=this.chart.timeScale();let index=bars.findIndex(b=>b.time>=ts);
    if(bars.length===1)return scale.timeToCoordinate(bars[0].time);
    if(index<0)index=bars.length-1;else if(index===0)index=1;
    const a=bars[index-1],b=bars[index],xa=scale.timeToCoordinate(a.time),xb=scale.timeToCoordinate(b.time);
    return xa==null||xb==null?null:xa+(xb-xa)*(ts-a.time)/(b.time-a.time||1);
  }
  draw(target,foreground){
    if(!this.chart||!this.series||!this.stock||!this.bars.length)return;
    target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width,height}})=>{
      const stock=this.stock,c=colors(),last=stock.bars.at(-1),right=width-8;let zoneTag=null;
      ctx.save();ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
      if(!foreground&&this.showPivots){
        const pivs=computeTraditionalPivotLevels(stock.pdh,stock.pdl,stock.previousClose,stock.direction);
        if(pivs.length){
          const ts=this.chart.timeScale();
          const rawStart=ts.timeToCoordinate(this.bars[0].time),rawEnd=ts.timeToCoordinate(this.bars.at(-1).time);
          const xStart=Math.max(0,rawStart??0),xEnd=Math.min(right,rawEnd??right);
          if(xEnd>xStart){
            ctx.strokeStyle='rgba(250, 204, 21, 0.7)';ctx.fillStyle='rgba(250, 204, 21, 0.85)';ctx.lineWidth=1;ctx.setLineDash([]);
            ctx.font='500 10px "JetBrains Mono",monospace';ctx.textBaseline='middle';
            const placeOutside=xStart>24;
            ctx.textAlign=placeOutside?'right':'left';
            const labelX=placeOutside?xStart-4:xStart+3;
            for(const piv of pivs){
              const y=this.series.priceToCoordinate(piv.price);
              if(y==null||y<8||y>height-8)continue;
              ctx.beginPath();ctx.moveTo(xStart,y);ctx.lineTo(xEnd,y);ctx.stroke();
              ctx.fillText(piv.label,labelX,y);
            }
          }
        }
      }
      if(!foreground&&this.shown){
        const obList=displayedOrderBlocks(stock).filter(z=>!this.filterObBySide||(stock.direction!=='bullish'&&stock.direction!=='bearish')||z.direction===stock.direction);
        for(const z of obList){
          const x=this.x(z.time),formedX=this.x(z.confirmedTime),endX=z.current?right:this.x(z.endTime);
          const y1=this.series.priceToCoordinate(z.high),y2=this.series.priceToCoordinate(z.low);if([x,formedX,endX,y1,y2].some(v=>v==null))continue;
          const current=z.current,color=z.direction==='bullish'?c.green:c.red;
          ctx.fillStyle=color;ctx.globalAlpha=current?.28:z.active?.18:.12;ctx.fillRect(x,y1,Math.max(2,endX-x),Math.max(2,y2-y1));
          ctx.strokeStyle=color;ctx.globalAlpha=current?1:z.active?.85:.65;ctx.lineWidth=current?1.8:1.2;ctx.strokeRect(x+.5,y1+.5,Math.max(2,endX-x),Math.max(2,y2-y1));
          const originEnd=this.x(z.time+300000);if(originEnd!=null){ctx.setLineDash([3,2]);ctx.globalAlpha=current?.95:.7;ctx.strokeRect(x,y1,Math.max(4,originEnd-x),Math.max(2,y2-y1));ctx.setLineDash([]);}
          ctx.setLineDash(current?[]:[3,4]);ctx.beginPath();ctx.moveTo(formedX,y1);ctx.lineTo(endX,y1);ctx.moveTo(formedX,y2);ctx.lineTo(endX,y2);ctx.stroke();ctx.setLineDash([]);
          if(!current){ctx.strokeStyle=color;ctx.globalAlpha=.32;ctx.setLineDash([2,3]);for(const price of [z.levels.stop,z.levels.target1,z.levels.target2]){const y=this.series.priceToCoordinate(price);if(y!=null){ctx.beginPath();ctx.moveTo(formedX,y);ctx.lineTo(endX,y);ctx.stroke();}}ctx.setLineDash([]);}
          if(current){const gradient=ctx.createLinearGradient(0,y2,0,height);gradient.addColorStop(0,(stock.direction==='bullish'?'rgba(0,223,152,0.10)':'rgba(255,69,106,0.07)'));gradient.addColorStop(1,'rgba(0,0,0,0)');ctx.fillStyle=gradient;ctx.globalAlpha=1;ctx.fillRect(x,y2,Math.max(2,right-x),height-y2);}
        }
      }
      if(foreground){
        if(this.showLevels&&this.shown&&stock.zone||this.optionLevels.length){
          const zoneX=this.showLevels&&this.shown&&stock.zone?(this.x(stock.zone.formedTime??stock.zone.time)??0):0;
          const annotations=[...(this.showLevels&&this.shown&&stock.zone?[
            {price:stock.target2,label:stock.direction==='bullish'?'R2':'S2',color:stock.direction==='bullish'?c.green:c.red,from:zoneX,solid:true},
            {price:stock.target1,label:stock.direction==='bullish'?'R1':'S1',color:stock.direction==='bullish'?c.green:c.red,from:zoneX,solid:true},
            {price:stock.zoneLevel,label:'OB Z',color:c.white,from:zoneX},
            {price:stock.stop,label:stock.direction==='bullish'?'S1':'R1',color:c.gold,from:zoneX},
            ...stock.ladder.map(l=>({...l,color:c.gold,from:this.x(l.time)??0})),
          ]:[]),...this.optionLevels.map(l=>({...l,color:l.side==='put'?c.blue:c.red,from:0}))].map(l=>({...l,y:this.series.priceToCoordinate(l.price)})).filter(l=>l.y!=null&&l.y>12&&l.y<height-8).sort((a,b)=>a.y-b.y);
          for(const l of annotations){
            const start=Math.max(3,l.from);ctx.strokeStyle=l.color;ctx.lineWidth=l.label==='OB Z'?1.15:.8;ctx.globalAlpha=.78;ctx.setLineDash(l.solid?[]:[3,4]);ctx.beginPath();ctx.moveTo(start,l.y);ctx.lineTo(right,l.y);ctx.stroke();ctx.setLineDash([]);ctx.globalAlpha=1;
          }
          const fontSize=width<500?10:11,items=annotations.map(l=>{const text=l.label+' '+number(l.price);ctx.font=`500 ${fontSize}px "JetBrains Mono",monospace`;const w=ctx.measureText(text).width+12;return {...l,text,lineY:l.y,x:width-w-6,y:l.y-9,w,h:17,priority:l.label==='OB Z'?0:l.label===(stock.direction==='bullish'?'S1':'R1')?1:l.color===c.gold?4:2};});
          const px=this.x(last.time),py=this.series.priceToCoordinate(last.close),obstacles=px==null||py==null?[]:[{x:px-13,y:py-13,w:26,h:26}];
          if(zoneTag)obstacles.push(zoneTag);const labels=layoutChartLabels(items,{width,height,padding:5,gap:4,obstacles});
          for(const l of labels){const cy=l.y+l.h/2;ctx.strokeStyle=l.color;ctx.globalAlpha=.7;ctx.lineWidth=.7;ctx.setLineDash([]);ctx.beginPath();ctx.moveTo(l.x-8,l.lineY);ctx.lineTo(l.x-3,cy);ctx.lineTo(l.x,cy);ctx.stroke();ctx.globalAlpha=.96;ctx.fillStyle=c.background;ctx.fillRect(l.x,l.y,l.w,l.h);ctx.globalAlpha=1;ctx.font=`500 ${fontSize}px "JetBrains Mono",monospace`;ctx.fillStyle=l.color;ctx.textBaseline='middle';ctx.fillText(l.text,l.x+6,cy);}
        }
        const px=this.x(last.time),py=this.series.priceToCoordinate(last.close);if(px!=null&&py!=null){const color=stock.direction==='bullish'?c.green:c.red;ctx.strokeStyle=color;ctx.globalAlpha=.6;ctx.setLineDash([2,3]);ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(right,py);ctx.stroke();ctx.setLineDash([]);ctx.fillStyle=color;ctx.globalAlpha=.13;ctx.beginPath();ctx.arc(px,py,12,0,Math.PI*2);ctx.fill();ctx.globalAlpha=.65;ctx.lineWidth=1;ctx.beginPath();ctx.arc(px,py,9,0,Math.PI*2);ctx.stroke();ctx.globalAlpha=1;ctx.strokeStyle=c.white;ctx.lineWidth=2.4;ctx.beginPath();ctx.arc(px,py,5.1,0,Math.PI*2);ctx.stroke();ctx.fillStyle=c.white;ctx.beginPath();ctx.arc(px,py,3,0,Math.PI*2);ctx.fill();}
      }
      ctx.restore();
    });
  }
}

export function createStockChart(container,{onHover}={}){
  container.dataset.canvasPalette='native';
  let current=null,options={},previousKey='',previousSeriesKey='',previousStyle='',previousRaw=[],rawByChartTime=new Map();
  const c=colors();
  const chart=createChart(container,{autoSize:true,layout:{background:{type:ColorType.Solid,color:c.background},textColor:c.light?c.text:'#ffffff',fontFamily:'JetBrains Mono, monospace',fontSize:10,attributionLogo:true},grid:{vertLines:{visible:false,color:c.grid},horzLines:{visible:false,color:c.grid}},rightPriceScale:{visible:true,borderVisible:true,borderColor:'#1a1a1a',scaleMargins:{top:.13,bottom:.08}},leftPriceScale:{visible:false},timeScale:{timeVisible:true,secondsVisible:false,borderColor:'#1a1a1a',rightOffset:5,barSpacing:7,minBarSpacing:1,fixLeftEdge:false,fixRightEdge:false,tickMarkFormatter:time=>new Date(Number(time)*1000).toISOString().slice(11,16)},localization:{timeFormatter:time=>new Date(Number(time)*1000).toISOString().slice(11,16),priceFormatter:number},crosshair:{mode:CrosshairMode.Normal,vertLine:{visible:true,labelVisible:true,color:'#71819180',style:LineStyle.Dashed,labelBackgroundColor:'#263441'},horzLine:{visible:true,labelVisible:true,color:'#71819180',style:LineStyle.Dashed,labelBackgroundColor:'#263441'}},handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{axisPressedMouseMove:true,mouseWheel:true,pinch:true},kineticScroll:{touch:true,mouse:false}});
  const candles=chart.addSeries(CandlestickSeries,{borderVisible:false,priceLineVisible:false,lastValueVisible:false,upColor:c.green,downColor:c.red,wickUpColor:c.green,wickDownColor:c.red});
  const seriesMarkers=createSeriesMarkers(candles,[]);
  // Inspect immediately on touch while the chart engine keeps owning pan/zoom.
  let candleReadout=null;
  function showCandleReadout(bar){const fullBar=bar?.open!=null?{...bar,volume:bar.volume??rawByChartTime.get(bar.time)?.volume??null,displayTime:new Date(Number(bar.time)*1000).toISOString().slice(11,16)}:null;if(onHover){onHover(fullBar);return;}if(!fullBar){if(candleReadout)candleReadout.hidden=true;return;}if(!candleReadout){candleReadout=document.createElement('output');candleReadout.className='card-candle-readout';candleReadout.setAttribute('aria-live','off');container.before(candleReadout);}candleReadout.hidden=false;candleReadout.textContent=fullBar.displayTime+' IST · O '+number(fullBar.open)+' H '+number(fullBar.high)+' L '+number(fullBar.low)+' C '+number(fullBar.close);}
  const touchInspect=event=>{if(event.pointerType==='mouse'||!event.isPrimary)return;const rect=container.getBoundingClientRect(),x=event.clientX-rect.left,logical=chart.timeScale().coordinateToLogical(x);if(logical==null)return;const bar=candles.dataByIndex(Math.round(logical));if(!bar||bar.close==null)return;chart.setCrosshairPosition(bar.close,bar.time,candles);showCandleReadout(bar);};  const inspectionEvents=new AbortController();let gesture=null,suppressClickUntil=0;
  container.addEventListener('pointerdown',event=>{if(!event.isPrimary)return;gesture={id:event.pointerId,x:event.clientX,y:event.clientY};touchInspect(event);},{passive:true,signal:inspectionEvents.signal});
  container.addEventListener('pointermove',event=>{if(gesture?.id===event.pointerId&&Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)>8)suppressClickUntil=performance.now()+450;touchInspect(event);},{passive:true,signal:inspectionEvents.signal});
  for(const type of ['pointercancel','pointerleave'])container.addEventListener(type,()=>{gesture=null;showCandleReadout(null);},{passive:true,signal:inspectionEvents.signal});
  container.addEventListener('pointerup',()=>{gesture=null;},{passive:true,signal:inspectionEvents.signal});
  container.addEventListener('click',event=>{if(performance.now()<suppressClickUntil){event.preventDefault();event.stopImmediatePropagation();}},{capture:true,signal:inspectionEvents.signal});

  const vwap=chart.addSeries(LineSeries,{color:c.blue,lineWidth:1,lineStyle:LineStyle.Dashed,crosshairMarkerVisible:false,priceLineVisible:false,lastValueVisible:false});
  const volume=chart.addSeries(HistogramSeries,{priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false,visible:false},1);
  const volDelta=chart.addSeries(CandlestickSeries,{priceFormat:{type:'volume'},borderVisible:false,priceLineVisible:false,lastValueVisible:false,upColor:c.green,downColor:c.red,wickUpColor:c.green,wickDownColor:c.red,visible:false},1);
  volDelta.createPriceLine({price:0,color:'rgba(148,163,184,0.4)',lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:false,title:''});
  const setups=new SetupPrimitive(),indicators=new IndicatorPrimitive();let annotationLines=[];candles.attachPrimitive(setups);candles.attachPrimitive(indicators);
  chart.subscribeCrosshairMove(param=>showCandleReadout(param.seriesData.get(candles)));
  function update(stock,nextOptions){
    current=stock;options=nextOptions;
    const palette=colors(),side=stock.direction,tf=options.timeframe??5,tfMs=tf*60000,raw=aggregateBars(stock.bars,tf),bars=raw.map(b=>({...b,time:chartTime(b.time)}));
    const filterBySide=!!options.filterObBySide;
    const obMode=options.obMode||'engine';
    const showObZones=options.showZones!==false;
    const obConfirmTimes=new Set();
    if(showObZones){
      if(obMode==='smc'){
        const smcSide=(filterBySide&&(side==='bullish'||side==='bearish'))?side:'both';
        const smcHits=detectSmcObHits({bars1m:stock.bars,tfBars:raw,tfMinutes:tf,pdh:stock.pdh??null,pdl:stock.pdl??null,pdc:stock.previousClose??null,side:smcSide});
        for(const h of smcHits)obConfirmTimes.add(chartTime(h.time));
      }else{
        const obZones=displayedOrderBlocks(stock).filter(z=>!filterBySide||(side!=='bullish'&&side!=='bearish')||z.direction===side);
        for(const z of obZones){
          const obCandleMs=Number.isFinite(z.formedTime)?z.formedTime:(Number.isFinite(z.confirmedTime)?z.confirmedTime-300000:NaN);
          if(!Number.isFinite(obCandleMs))continue;
          obConfirmTimes.add(chartTime(Math.floor(obCandleMs/tfMs)*tfMs));
        }
      }
    }
    const seriesKey=stock.symbol+'|'+tf+'|'+stock.sessionDate,key=seriesKey+'|'+[showObZones,obMode,filterBySide,side,[...obConfirmTimes].join(',')].join(':')+'|'+raw.map(b=>[b.time,b.open,b.high,b.low,b.close,b.volume].join(',')).join(';');
    const volMode=options.volMode||'delta',showVol=!!options.showVolume;
    const styleKey=JSON.stringify([palette.light,side,options.showVWAP!==false,showVol,volMode]);
    if(styleKey!==previousStyle){chart.applyOptions({layout:{background:{type:ColorType.Solid,color:palette.background},textColor:palette.light?palette.text:'#ffffff'},grid:{vertLines:{visible:false,color:palette.grid},horzLines:{visible:false,color:palette.grid}},timeScale:{borderColor:palette.light?'#e9edf1':'#1a1a1a'},crosshair:{vertLine:{visible:true,labelVisible:true,color:palette.light?'#8091a180':'#71819180',labelBackgroundColor:palette.light?'#e2e8f0':'#263441'},horzLine:{visible:true,labelVisible:true,color:palette.light?'#8091a180':'#71819180',labelBackgroundColor:palette.light?'#e2e8f0':'#263441'}},rightPriceScale:{visible:true,borderVisible:true,borderColor:palette.light?'#e9edf1':'#1a1a1a',scaleMargins:{top:.13,bottom:.08}}});
    candles.applyOptions({upColor:palette.green,wickUpColor:palette.green,downColor:palette.red,wickDownColor:palette.red});
    vwap.applyOptions({visible:options.showVWAP!==false,color:palette.blue});volume.applyOptions({visible:showVol&&volMode==='normal'});volDelta.applyOptions({visible:showVol&&volMode==='delta',upColor:palette.green,wickUpColor:palette.green,downColor:palette.red,wickDownColor:palette.red});const volPane=chart.panes?.()[1];if(volPane)volPane.setHeight(showVol?110:0);previousStyle=styleKey;}
    if(key!==previousKey){
      rawByChartTime=new Map(bars.map(b=>[b.time,b]));
      const visibleRange=seriesKey===previousSeriesKey?chart.timeScale().getVisibleLogicalRange():null;
      const from=seriesKey===previousSeriesKey?seriesUpdateStart(previousRaw,raw):null,vwapValues=vwapSeries(raw),deltaBars=computeVolDeltaBars(stock.bars,tf),candle=b=>obConfirmTimes.has(b.time)?{time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,color:'#facc15',borderColor:'#facc15',wickColor:'#facc15'}:{time:b.time,open:b.open,high:b.high,low:b.low,close:b.close},vol=b=>({time:b.time,value:b.volume,color:b.close>=b.open?palette.green:palette.red});
      if(from==null){candles.setData(bars.map(candle));vwap.setData(vwapValues.map((value,i)=>({time:bars[i].time,value})));volume.setData(bars.map(vol));volDelta.setData(deltaBars);}
      else{for(let i=from;i<bars.length;i++){candles.update(candle(bars[i]));vwap.update({time:bars[i].time,value:vwapValues[i]});volume.update(vol(bars[i]));}volDelta.setData(deltaBars);}
      previousRaw=raw;
      if(seriesKey!==previousSeriesKey){const gutter=Math.min(130,container.clientWidth*.28),extra=bars.length*gutter/Math.max(100,container.clientWidth-gutter);chart.timeScale().setVisibleLogicalRange({from:-1,to:bars.length+extra});}
      else if(visibleRange)chart.timeScale().setVisibleLogicalRange(visibleRange);
      previousKey=key;previousSeriesKey=seriesKey;
    }
    const rawMarkers=Array.isArray(stock.confluenceMarkers)?stock.confluenceMarkers:[];
    const allFour=stock.allFourMarker&&Number.isFinite(stock.allFourMarker.time)?stock.allFourMarker:null;
    if((rawMarkers.length||allFour)&&bars.length){
      const mapped=[];
      for(const m of rawMarkers){
        const snappedMs=Math.floor(m.time/tfMs)*tfMs;
        const t=chartTime(snappedMs);
        const signalBar=bars.find(b=>b.time>=t)||bars.at(-1);
        const isBull=m.side==='BULL'||m.side==='bullish';
        mapped.push({time:signalBar.time,position:isBull?'belowBar':'aboveBar',color:'#facc15',shape:isBull?'arrowUp':'arrowDown',text:'4/4'});
        const afterBars=bars.filter(b=>b.time>signalBar.time);
        if(afterBars.length&&signalBar.close>0){
          let peakBar=afterBars[0];
          for(const b of afterBars){
            if(isBull?b.high>peakBar.high:b.low<peakBar.low)peakBar=b;
          }
          const extreme=isBull?peakBar.high:peakBar.low;
          const movePct=((extreme-signalBar.close)/signalBar.close)*100;
          if((isBull&&movePct>0)||(!isBull&&movePct<0)){
            mapped.push({
              time:peakBar.time,
              position:isBull?'aboveBar':'belowBar',
              color:'#ffffff',
              shape:'circle',
              text:`MAX Move : ${movePct>0?'+':''}${movePct.toFixed(2)}%`,
            });
          }
        }
      }
      if(allFour){
        const confirmSec=chartTime(allFour.time-1);
        const allBar=[...bars].reverse().find(b=>b.time<=confirmSec)||bars[0];
        const isBull=allFour.side==='BULL'||allFour.side==='bullish';
        mapped.push({
          time:allBar.time,
          position:isBull?'belowBar':'aboveBar',
          color:'#facc15',
          shape:isBull?'arrowUp':'arrowDown',
          text:'ALL 4',
        });
      }
      mapped.sort((a,b)=>a.time-b.time);
      seriesMarkers.setMarkers(mapped);
    }else{seriesMarkers.setMarkers([]);}
    const chain=stock.derivatives?.optionChains?.find(c=>c.available&&c.expiry===options.oiExpiry),optionLevels=options.showOptionOI&&chain?[...chain.putSupportStrikes.map(price=>({price,side:'put',label:'PUT OI '+chain.expiry})),...chain.callResistanceStrikes.map(price=>({price,side:'call',label:'CALL OI '+chain.expiry}))]:[];
    setups.update(stock,bars,showObZones&&obMode!=='smc',optionLevels,options.showLevels!==false,filterBySide,!!options.showPivots);indicators.update(raw,tf,options.indicators,options.asOf??Math.min(Date.now(),(stock.lastCandleAt??stock.bars.at(-1).time)+60000));for(const line of annotationLines)candles.removePriceLine(line);annotationLines=(options.annotations||[]).map(note=>candles.createPriceLine({price:note.price,color:'#b39450',lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:false,title:''}));
    if(Number.isFinite(stock.pdh))annotationLines.push(candles.createPriceLine({price:stock.pdh,color:palette.red,lineWidth:1.5,lineStyle:LineStyle.Solid,axisLabelVisible:true,title:'PDH'}));
    if(Number.isFinite(stock.pdl))annotationLines.push(candles.createPriceLine({price:stock.pdl,color:palette.green,lineWidth:1.5,lineStyle:LineStyle.Solid,axisLabelVisible:true,title:'PDL'}));
    if(options.showOrb!==false){
      const orb=computeOrbRanges(raw);
      if(Number.isFinite(orb.h30))annotationLines.push(candles.createPriceLine({price:orb.h30,color:palette.red,lineWidth:1.1,lineStyle:LineStyle.Dashed,axisLabelVisible:true,title:'30M H'}));
      if(Number.isFinite(orb.l30))annotationLines.push(candles.createPriceLine({price:orb.l30,color:palette.green,lineWidth:1.1,lineStyle:LineStyle.Dashed,axisLabelVisible:true,title:'30M L'}));
      if(Number.isFinite(orb.h1h))annotationLines.push(candles.createPriceLine({price:orb.h1h,color:palette.red,lineWidth:1.1,lineStyle:LineStyle.Dotted,axisLabelVisible:true,title:'1H H'}));
      if(Number.isFinite(orb.l1h))annotationLines.push(candles.createPriceLine({price:orb.l1h,color:palette.green,lineWidth:1.1,lineStyle:LineStyle.Dotted,axisLabelVisible:true,title:'1H L'}));
    }container.dataset.indicatorBars=String(indicators.data?.bars.length||0);container.dataset.indicatorVolumeAvailable=String(!!indicators.data?.volumeAvailable);container.dispatchEvent(new Event('orderbook-indicators'));container.dataset.optionOiLevels=String(optionLevels.length);
    container.dataset.theme=palette.light?'light':'dark';container.dataset.background=palette.background;container.dataset.symbol=stock.symbol;container.dataset.timeframe=String(tf);container.dataset.candles=String(bars.length);container.dataset.engine='TradingView Lightweight Charts 5.3.0';
    container.dataset.orderBlocks=String(displayedOrderBlocks(stock).length);container.dataset.activeOrderBlock=stock.zone?stock.zone.low+'–'+stock.zone.high:'';container.setAttribute('aria-label',stock.symbol+' price chart'+(stock.zone?', '+stock.zone.direction+' order block '+number(stock.zone.low)+' to '+number(stock.zone.high):', no active order block'));container.removeAttribute('title');
  }
  return {update,flush(){if(container.clientWidth&&container.clientHeight)chart.takeScreenshot(false,true);},fit(){if(!current)return;chart.priceScale('right').applyOptions({autoScale:true});const n=aggregateBars(current.bars,options.timeframe??5).length,gutter=Math.min(130,container.clientWidth*.28);chart.timeScale().setVisibleLogicalRange({from:-1,to:n+n*gutter/Math.max(100,container.clientWidth-gutter)});},remove(){inspectionEvents.abort();candleReadout?.remove();candleReadout=null;candles.detachPrimitive(setups);candles.detachPrimitive(indicators);chart.remove();},chart,candles};
}
