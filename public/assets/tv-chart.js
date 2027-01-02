import {IndicatorPrimitive} from './indicator-primitive.js';
import {seriesUpdateStart} from './render-utils.js';
import {formatNumber,formatDisplayDate} from './format.js';
import {createChart,CandlestickSeries,LineSeries,HistogramSeries,LineStyle,ColorType,CrosshairMode,createSeriesMarkers} from './vendor/lightweight-charts-5.3.0.mjs';
import {aggregateBars,vwapSeries} from './engine.js';
import {layoutChartLabels} from './chart-labels.js';
import {displayedOrderBlocks} from './order-block-display.js';
import {detectSmcObHits,computeTraditionalPivotLevels,evaluateChartRules,scoreChartOrderBlocks,filterSmcObHits} from './smc-ob.js';
import {computeCisdSignals} from './cisd.js';
import {ensureSectorFlowBySymbol,ensureSectorTimeline,lookupSectorRankAtTime} from './universal-table-filter.js';
import {ensureDailyBars,mergeLiveDailyBar,computeAjaxRange1D,evaluateRangeRule} from './ajax-range.js';

class RangePrimitive{
  constructor(){this._data=null;this._shown=false;this._attached=null;}
  attached(p){this._attached=p;}
  detached(){this._attached=null;}
  update(data,shown){this._data=data||null;this._shown=!!shown;this._attached?.requestUpdate?.();}
  paneViews(){
    const self=this;
    return [{zOrder:()=>'top',renderer:()=>({draw(target){
      if(!self._shown||!self._data||!self._attached?.chart||!self._attached?.series)return;
      const {boxes,markers,triangles,activeBox}=self._data;
      if(!boxes?.length&&!markers?.length&&!triangles?.length)return;
      target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width,height}})=>{
        const ts=self._attached.chart.timeScale();
        const series=self._attached.series;
        const light=document.documentElement.dataset.theme==='light';
        const borderCol=light?'#182b35':'#ffffff';
        const bgCol=light?'#ffffff':'#000000';
        ctx.save();
        ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();

        // 1. Boxes (100% transparent fill, crisp white 1px border — last 3 ranges only)
        ctx.strokeStyle=borderCol;
        ctx.lineWidth=1;
        ctx.setLineDash([]);
        for(const b of (boxes||[]).slice(-3)){
          const x1=ts.timeToCoordinate(chartTime(b.startTime));
          const x2=ts.timeToCoordinate(chartTime(b.endTime));
          const y1=series.priceToCoordinate(b.top);
          const y2=series.priceToCoordinate(b.bottom);
          if([x1,x2,y1,y2].some(v=>v==null||!Number.isFinite(v)))continue;
          const left=Math.min(x1,x2)-3;
          const right=Math.max(x1,x2)+3;
          const top=Math.min(y1,y2);
          const bot=Math.max(y1,y2);
          ctx.strokeRect(left,top,Math.max(4,right-left),Math.max(2,bot-top));
        }

        // 1b. Active BOX High / BOX Low horizontal lines (skipped on 1D)
        if(activeBox&&!self._isDaily){
          const xStart=ts.timeToCoordinate(chartTime(activeBox.startTime));
          const yHi=series.priceToCoordinate(activeBox.top);
          const yLo=series.priceToCoordinate(activeBox.bottom);
          const fromX=xStart!=null&&Number.isFinite(xStart)?Math.max(0,xStart-3):0;
          const fontSize=width<500?10:11;
          ctx.font=`500 ${fontSize}px "JetBrains Mono",monospace`;
          ctx.textBaseline='middle';
          ctx.textAlign='left';
          const boxLevels=[
            {y:yHi,label:`BOX High ${number(activeBox.top)}`,color:'#ff5252'},
            {y:yLo,label:`BOX Low ${number(activeBox.bottom)}`,color:'#00e676'},
          ];
          for(const lv of boxLevels){
            if(lv.y==null||!Number.isFinite(lv.y)||lv.y<8||lv.y>height-8)continue;
            ctx.strokeStyle=lv.color;
            ctx.lineWidth=1;
            ctx.globalAlpha=0.8;
            ctx.setLineDash([3,4]);
            ctx.beginPath();ctx.moveTo(fromX,lv.y);ctx.lineTo(width,lv.y);ctx.stroke();
            ctx.setLineDash([]);
            const tw=ctx.measureText(lv.label).width+10;
            const lx=width-tw-6;
            const ly=lv.y-8;
            ctx.globalAlpha=0.95;
            ctx.fillStyle=bgCol;
            ctx.fillRect(lx,ly,tw,16);
            ctx.globalAlpha=1;
            ctx.fillStyle=lv.color;
            ctx.fillText(lv.label,lx+5,lv.y);
          }
        }

        // 2. Start (yellow ▲ below bar) & End (red ▼ above bar) tiny markers
        for(const m of markers||[]){
          const x=ts.timeToCoordinate(chartTime(m.time));
          const y=series.priceToCoordinate(m.price);
          if(x==null||y==null||!Number.isFinite(x)||!Number.isFinite(y))continue;
          ctx.beginPath();
          if(m.kind==='start'){
            const tipY=y+5;
            ctx.fillStyle='#facc15';
            ctx.moveTo(x,tipY);
            ctx.lineTo(x-4,tipY+6);
            ctx.lineTo(x+4,tipY+6);
          }else{
            const tipY=y-5;
            ctx.fillStyle='#ff5252';
            ctx.moveTo(x,tipY);
            ctx.lineTo(x-4,tipY-6);
            ctx.lineTo(x+4,tipY-6);
          }
          ctx.closePath();
          ctx.fill();
        }

        // 3. Symmetrical Triangles (#00e676 upper, #ff5252 lower, crisp white "TRIANGLE" badge)
        for(const tr of triangles||[]){
          const x1=ts.timeToCoordinate(chartTime(tr.startTime));
          const x2=ts.timeToCoordinate(chartTime(tr.endTime));
          const y1Hi=series.priceToCoordinate(tr.y1Hi);
          const y2Hi=series.priceToCoordinate(tr.y2Hi);
          const y1Lo=series.priceToCoordinate(tr.y1Lo);
          const y2Lo=series.priceToCoordinate(tr.y2Lo);
          if([x1,x2,y1Hi,y2Hi,y1Lo,y2Lo].some(v=>v==null||!Number.isFinite(v)))continue;
          ctx.lineWidth=2;
          ctx.strokeStyle='#00e676';
          ctx.beginPath();ctx.moveTo(x1,y1Hi);ctx.lineTo(x2,y2Hi);ctx.stroke();
          ctx.strokeStyle='#ff5252';
          ctx.beginPath();ctx.moveTo(x1,y1Lo);ctx.lineTo(x2,y2Lo);ctx.stroke();

          const lx=ts.timeToCoordinate(chartTime(tr.labelTime));
          const ly=series.priceToCoordinate(tr.labelPrice);
          if(lx!=null&&ly!=null&&Number.isFinite(lx)&&Number.isFinite(ly)){
            ctx.font='700 9px "Inter Tight",sans-serif';
            const txt='TRIANGLE';
            const tw=ctx.measureText(txt).width+10;
            const th=15;
            const bx=lx-tw/2;
            const by=ly;
            ctx.fillStyle='#ffffff';
            ctx.beginPath();
            ctx.moveTo(lx,by-4);
            ctx.lineTo(lx-4,by);
            ctx.lineTo(lx+4,by);
            ctx.closePath();
            ctx.fill();
            ctx.beginPath();
            ctx.roundRect(bx,by,tw,th,3);
            ctx.fill();
            ctx.fillStyle='#000000';
            ctx.textAlign='center';
            ctx.textBaseline='middle';
            ctx.fillText(txt,lx,by+th/2+0.5);
          }
        }
        ctx.restore();
      });
    }})}];
  }
}

class CisdLevelsPrimitive{
  constructor(){this._levels=[];this._attached=null;}
  attached(p){this._attached=p;}
  detached(){this._attached=null;}
  update(levels){this._levels=levels||[];this._attached?.requestUpdate?.();}
  paneViews(){
    const levels=this._levels,att=this._attached;
    return [{zOrder:()=>'top',renderer:()=>({draw(target){
      if(!levels.length||!att?.chart||!att?.series)return;
      target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width}})=>{
        const ts=att.chart.timeScale();
        ctx.save();
        ctx.strokeStyle='rgba(250, 204, 21, 0.72)';
        ctx.fillStyle='rgba(250, 204, 21, 0.9)';
        ctx.lineWidth=1;
        ctx.font='italic 600 10px "Inter Tight",sans-serif';
        ctx.textAlign='left';
        ctx.textBaseline='middle';
        for(const lvl of levels){
          const x1=ts.timeToCoordinate(lvl.startTime);
          const x2raw=ts.timeToCoordinate(lvl.endTime);
          const y=att.series.priceToCoordinate(lvl.price);
          if(x1==null||y==null)continue;
          const x2=Math.min(width-45,(x2raw??x1)+28);
          if(x2<=x1)continue;
          ctx.beginPath();
          ctx.moveTo(x1,y);
          ctx.lineTo(x2,y);
          ctx.stroke();
          ctx.fillText(lvl.label||'',x2+4,y);
        }
        ctx.restore();
      });
    }})}];
  }
}

class APlusBodyLabelPrimitive{
  constructor(){this._items=[];this._attached=null;}
  attached(p){this._attached=p;}
  detached(){this._attached=null;}
  update(items){this._items=items||[];this._attached?.requestUpdate?.();}
  paneViews(){
    const items=this._items,att=this._attached;
    return [{zOrder:()=>'top',renderer:()=>({draw(target){
      if(!items.length||!att?.chart||!att?.series)return;
      target.useMediaCoordinateSpace(({context:ctx})=>{
        const ts=att.chart.timeScale();
        ctx.save();
        ctx.font='700 10px "Inter Tight",sans-serif';
        ctx.textAlign='center';
        ctx.textBaseline='middle';
        const padX=4,pillW=22,pillH=14,r=4;
        for(const item of items){
          const x=ts.timeToCoordinate(item.time);
          const isBull=item.side!=='BEAR';
          const anchorY=att.series.priceToCoordinate(isBull?item.low:item.high);
          if(x==null||anchorY==null)continue;
          const cy=isBull?anchorY+12:anchorY-12;
          const bx=x-pillW/2,by=cy-pillH/2;
          ctx.fillStyle=isBull?'#00df98':'#ff456a';
          ctx.beginPath();
          ctx.roundRect(bx,by,pillW,pillH,r);
          ctx.fill();
          ctx.fillStyle=isBull?'#04120c':'#ffffff';
          ctx.fillText('A+',x,cy+0.5);
        }
        ctx.restore();
      });
    }})}];
  }
}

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
function emaSeries(bars,period){
  if(!Array.isArray(bars)||!bars.length)return [];
  const k=2/(period+1),out=[];let ema=Number(bars[0]?.close??0);
  for(let i=0;i<bars.length;i++){
    const c=Number(bars[i]?.close??ema);
    if(i>0)ema=c*k+ema*(1-k);
    out.push({time:bars[i].time,value:ema});
  }
  return out;
}
function formatRulerVolume(vol){
  const n=Number(vol);
  if(!Number.isFinite(n)||n<=0)return '';
  if(n>=1e9)return (n/1e9).toFixed(2)+' B';
  if(n>=1e6)return (n/1e6).toFixed(2)+' M';
  if(n>=1e3)return (n/1e3).toFixed(2)+' K';
  return String(Math.round(n));
}
function formatRulerDuration(ms){
  const totalMin=Math.max(0,Math.round(Math.abs(ms)/60000));
  if(totalMin<=0)return '0m';
  const days=Math.floor(totalMin/1440),remMin=totalMin%1440,hrs=Math.floor(remMin/60),mins=remMin%60;
  if(days>0)return hrs>0?`${days}d ${hrs}h`:`${days}d`;
  if(hrs>0)return mins>0?`${hrs}h ${mins}m`:`${hrs}h`;
  return `${mins}m`;
}
class RulerPrimitive{
  constructor(pillEl){
    this.chart=null;this.series=null;this.requestUpdate=null;this.pillEl=pillEl;
    this.anchor=null;this.end=null;this.bars=[];this.paneWidth=0;this.paneHeight=0;
    this.lastPillHtml='';this.pillW=140;this.pillH=58;
    this.views=[{zOrder:()=> 'top',renderer:()=>({draw:target=>this.draw(target)})}];
  }
  attached({chart,series,requestUpdate}){this.chart=chart;this.series=series;this.requestUpdate=requestUpdate;}
  detached(){this.chart=null;this.series=null;this.requestUpdate=null;}
  paneViews(){return this.views;}
  setState(anchor,end,bars){
    this.anchor=anchor;this.end=end;this.bars=bars||[];
    if(!anchor||!end){this.hidePill();}
    this.requestUpdate?.();
  }
  hidePill(){if(this.pillEl){this.pillEl.style.display='none';this.lastPillHtml='';}}
  drawArrowHead(ctx,x,y,dx,dy,size=6){
    const ang=Math.atan2(dy,dx);
    ctx.beginPath();
    ctx.moveTo(x-size*Math.cos(ang-Math.PI/6),y-size*Math.sin(ang-Math.PI/6));
    ctx.lineTo(x,y);
    ctx.lineTo(x-size*Math.cos(ang+Math.PI/6),y-size*Math.sin(ang+Math.PI/6));
    ctx.stroke();
  }
  draw(target){
    if(!this.chart||!this.series||!this.anchor||!this.end||!this.bars.length){this.hidePill();return;}
    target.useMediaCoordinateSpace(({context:ctx,mediaSize:{width,height}})=>{
      this.paneWidth=width;this.paneHeight=height;
      const ts=this.chart.timeScale();
      const x1=ts.logicalToCoordinate(this.anchor.idx)??ts.timeToCoordinate(this.anchor.time);
      const x2=ts.logicalToCoordinate(this.end.idx)??ts.timeToCoordinate(this.end.time);
      const y1=this.series.priceToCoordinate(this.anchor.price);
      const y2=this.series.priceToCoordinate(this.end.price);
      if([x1,x2,y1,y2].some(v=>v==null||!Number.isFinite(v))){this.hidePill();return;}

      const diff=this.end.price-this.anchor.price;
      const pct=this.anchor.price?(diff/this.anchor.price)*100:0;
      const isUp=diff>=0;
      const accent=isUp?'#2962ff':'#f23645';
      const fill=isUp?'rgba(41, 98, 255, 0.16)':'rgba(242, 54, 69, 0.16)';

      const left=Math.min(x1,x2),right=Math.max(x1,x2);
      const top=Math.min(y1,y2),bottom=Math.max(y1,y2);
      const rectW=Math.max(1,right-left),rectH=Math.max(1,bottom-top);

      ctx.save();
      ctx.beginPath();ctx.rect(0,0,width,height);ctx.clip();
      ctx.fillStyle=fill;
      ctx.fillRect(left,top,rectW,rectH);
      ctx.strokeStyle=accent;
      ctx.lineWidth=1;
      ctx.setLineDash([]);
      if(Math.abs(x2-x1)>=4){
        const midY=(top+bottom)/2;
        ctx.beginPath();ctx.moveTo(x1,midY);ctx.lineTo(x2,midY);ctx.stroke();
        this.drawArrowHead(ctx,x2,midY,x2>=x1?1:-1,0,5.5);
      }
      if(Math.abs(y2-y1)>=4){
        const midX=(left+right)/2;
        ctx.beginPath();ctx.moveTo(midX,y1);ctx.lineTo(midX,y2);ctx.stroke();
        this.drawArrowHead(ctx,midX,y2,0,y2>=y1?1:-1,5.5);
      }
      ctx.restore();

      if(this.pillEl){
        const lo=Math.min(this.anchor.idx,this.end.idx),hi=Math.max(this.anchor.idx,this.end.idx);
        const spanBars=hi-lo;
        let volSum=0;
        for(let i=lo;i<=hi;i++)volSum+=this.bars[i]?.volume||0;
        const durMs=Math.abs((this.bars[hi]?.rawTime??0)-(this.bars[lo]?.rawTime??0));
        const signDiff=diff>=0?'+':'\u2212';
        const signPct=pct>=0?'+':'\u2212';
        const line1=`${signDiff}${Math.abs(diff).toFixed(2)} (${signPct}${Math.abs(pct).toFixed(2)}%)`;
        const line2=`${spanBars===1?'1 bar':`${spanBars} bars`}, ${formatRulerDuration(durMs)}`;
        const volStr=formatRulerVolume(volSum);
        const html=`<div>${line1}</div><div>${line2}</div>${volStr?`<div>Vol ${volStr}</div>`:''}`;
        if(html!==this.lastPillHtml){
          this.pillEl.innerHTML=html;
          this.pillEl.style.background=accent;
          this.pillEl.style.display='block';
          this.pillW=this.pillEl.offsetWidth||140;
          this.pillH=this.pillEl.offsetHeight||58;
          this.lastPillHtml=html;
        }else if(this.pillEl.style.display==='none'){
          this.pillEl.style.display='block';
        }
        const midX=(left+right)/2;
        const px=Math.max(6,Math.min(Math.max(6,width-this.pillW-6),midX-this.pillW/2));
        let py=isUp?top-this.pillH-8:bottom+8;
        if(isUp&&py<4)py=top+8;
        else if(!isUp&&py+this.pillH>height-4)py=bottom-this.pillH-8;
        py=Math.max(4,Math.min(Math.max(4,height-this.pillH-4),py));
        this.pillEl.style.transform=`translate3d(${Math.round(px)}px, ${Math.round(py)}px, 0)`;
      }
    });
  }
}
function colors(){const light=document.documentElement.dataset.theme==='light';return {light,background:light?'#ffffff':'#000000',text:light?'#5b687a':'#848e9c',grid:light?'#e9edf1':'#000000',green:'#089981',red:'#f23645',greenLevel:'rgba(8, 153, 129, 0.7)',redLevel:'rgba(242, 54, 69, 0.7)',grey:light?'#8794a1':'#657384',gold:light?'#ab7300':'#ffc345',white:light?'#182b35':'#e4f8ef',blue:light?'#5277bf':'#5f86c1',vwapPink:light?'#db2777':'#ec4899',ema9:light?'rgba(8, 145, 178, 0.7)':'rgba(0, 255, 255, 0.7)',ema20:light?'rgba(202, 138, 4, 0.7)':'rgba(255, 255, 0, 0.7)'};}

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
  update(stock,bars,shown,optionLevels=[],showLevels=true,filterObBySide=false,showPivots=false,showOrb=true,boxLevels=null){this.stock=stock;this.bars=bars;this.shown=shown;this.showLevels=showLevels;this.filterObBySide=filterObBySide;this.showPivots=showPivots;this.showOrb=showOrb;this.optionLevels=optionLevels;this.boxLevels=boxLevels;this.requestUpdate?.();}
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
      if(!foreground){
        const ts=this.chart.timeScale();
        const rawStart=ts.timeToCoordinate(this.bars[0].time),rawEnd=ts.timeToCoordinate(this.bars.at(-1).time);
        const xStart=Math.max(0,rawStart??0);
        const xEnd=right;
        if(xEnd>xStart){
          const placeOutside=xStart>32;
          const leftLabelX=placeOutside?xStart-5:xStart+4;
          const leftAlign=placeOutside?'right':'left';
          ctx.font='500 10px "JetBrains Mono",monospace';ctx.textBaseline='middle';ctx.setLineDash([]);ctx.lineWidth=1;

          const deoverlap=(items,gap=13)=>{
            const sorted=[...items].sort((a,b)=>a.y-b.y);
            for(let i=1;i<sorted.length;i++){
              if(sorted[i].y-sorted[i-1].y<gap)sorted[i].y=sorted[i-1].y+gap;
            }
            for(let i=sorted.length-1;i>=0;i--){
              const maxAllowed=height-10-(sorted.length-1-i)*gap;
              if(sorted[i].y>maxAllowed)sorted[i].y=maxAllowed;
            }
            return sorted;
          };

          // Left-side levels: PDHL & ORB (30M / 1H)
          const leftItems=[];
          const sessionLines=[];
          if(Number.isFinite(stock.pdh))sessionLines.push({price:stock.pdh,col:'rgba(239, 68, 68, 0.72)',label:'PDH',textCol:'rgba(255, 255, 255, 0.85)'});
          if(Number.isFinite(stock.pdl))sessionLines.push({price:stock.pdl,col:'rgba(34, 197, 94, 0.72)',label:'PDL',textCol:'rgba(255, 255, 255, 0.85)'});
          if(this.showOrb){
            const orb=computeOrbRanges(this.bars.map(b=>({time:b.rawTime??b.time,high:b.high,low:b.low})));
            if(Number.isFinite(orb.h30))sessionLines.push({price:orb.h30,col:'rgba(239, 68, 68, 0.65)',label:'30M',textCol:'rgba(255, 255, 255, 0.8)'});
            if(Number.isFinite(orb.l30))sessionLines.push({price:orb.l30,col:'rgba(34, 197, 94, 0.65)',label:'30M',textCol:'rgba(255, 255, 255, 0.8)'});
            if(Number.isFinite(orb.h1h))sessionLines.push({price:orb.h1h,col:'rgba(239, 68, 68, 0.65)',label:'1H',textCol:'rgba(255, 255, 255, 0.8)'});
            if(Number.isFinite(orb.l1h))sessionLines.push({price:orb.l1h,col:'rgba(34, 197, 94, 0.65)',label:'1H',textCol:'rgba(255, 255, 255, 0.8)'});
          }
          for(const sl of sessionLines){
            const y=this.series.priceToCoordinate(sl.price);
            if(y==null||y<8||y>height-8)continue;
            ctx.strokeStyle=sl.col;
            ctx.beginPath();ctx.moveTo(xStart,y);ctx.lineTo(xEnd,y);ctx.stroke();
            leftItems.push({lineY:y,y,label:sl.label,color:sl.textCol});
          }
          ctx.textAlign=leftAlign;
          for(const it of deoverlap(leftItems)){
            const tw=ctx.measureText(it.label).width+6;
            const bx=leftAlign==='right'?leftLabelX-tw+3:leftLabelX-3;
            ctx.fillStyle=c.background;ctx.globalAlpha=0.82;
            ctx.fillRect(bx,it.y-6.5,tw,13);
            ctx.globalAlpha=1;ctx.fillStyle=it.color;
            ctx.fillText(it.label,leftLabelX,it.y);
          }

          // Right-side levels: BOX High/Low & Traditional Pivots
          const rightItems=[];
          if(this.boxLevels){
            const boxLines=[];
            if(Number.isFinite(this.boxLevels.top))boxLines.push({price:this.boxLevels.top,col:'rgba(255, 255, 255, 0.78)',label:'BOX High',textCol:'#ffffff'});
            if(Number.isFinite(this.boxLevels.bottom))boxLines.push({price:this.boxLevels.bottom,col:'rgba(255, 255, 255, 0.78)',label:'BOX Low',textCol:'#ffffff'});
            ctx.setLineDash([4,3]);
            for(const bl of boxLines){
              const y=this.series.priceToCoordinate(bl.price);
              if(y==null||y<8||y>height-8)continue;
              ctx.strokeStyle=bl.col;
              ctx.beginPath();ctx.moveTo(xStart,y);ctx.lineTo(xEnd,y);ctx.stroke();
              rightItems.push({lineY:y,y,label:bl.label,color:bl.textCol});
            }
            ctx.setLineDash([]);
          }
          if(this.showPivots){
            const pivs=computeTraditionalPivotLevels(stock.pdh,stock.pdl,stock.previousClose,stock.direction);
            if(pivs.length){
              ctx.strokeStyle='rgba(250, 204, 21, 0.7)';
              for(const piv of pivs){
                const y=this.series.priceToCoordinate(piv.price);
                if(y==null||y<8||y>height-8)continue;
                ctx.beginPath();ctx.moveTo(xStart,y);ctx.lineTo(xEnd,y);ctx.stroke();
                rightItems.push({lineY:y,y,label:piv.label,color:'rgba(250, 204, 21, 0.9)'});
              }
            }
          }
          ctx.textAlign='right';
          for(const it of deoverlap(rightItems)){
            const tw=ctx.measureText(it.label).width+8;
            ctx.fillStyle=c.background;ctx.globalAlpha=0.88;
            ctx.fillRect(right-tw+2,it.y-6.5,tw,13);
            ctx.globalAlpha=1;ctx.fillStyle=it.color;
            ctx.fillText(it.label,right-2,it.y);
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
      }
      ctx.restore();
    });
  }
}

export function createStockChart(container,{onHover}={}){
  container.dataset.canvasPalette='native';
  if(getComputedStyle(container).position==='static')container.style.position='relative';
  let current=null,options={},previousKey='',previousSeriesKey='',previousStyle='',previousRaw=[],rawByChartTime=new Map(),rulerBars=[],firstChartBarTime=null,currentIsDaily=false;
  const c=colors();
  const chart=createChart(container,{autoSize:true,layout:{background:{type:ColorType.Solid,color:c.background},textColor:c.light?c.text:'#ffffff',fontFamily:'JetBrains Mono, monospace',fontSize:10,attributionLogo:true},grid:{vertLines:{visible:false,color:c.grid},horzLines:{visible:false,color:c.grid}},rightPriceScale:{visible:true,borderVisible:true,borderColor:'#1a1a1a',scaleMargins:{top:.13,bottom:.08}},leftPriceScale:{visible:false},timeScale:{timeVisible:true,secondsVisible:false,borderColor:'#1a1a1a',rightOffset:5,barSpacing:7,minBarSpacing:1,fixLeftEdge:false,fixRightEdge:false,tickMarkFormatter:time=>{const iso=new Date(Number(time)*1000).toISOString();if(currentIsDaily)return formatDisplayDate(iso.slice(0,10));if(firstChartBarTime!=null&&Number(time)===Number(firstChartBarTime)&&current?.sessionDate){return formatDisplayDate(current.sessionDate);}return iso.slice(11,16);}},localization:{timeFormatter:time=>{const iso=new Date(Number(time)*1000).toISOString();return currentIsDaily?iso.slice(0,10):iso.slice(11,16);},priceFormatter:number},crosshair:{mode:CrosshairMode.Normal,vertLine:{visible:true,labelVisible:true,color:'#71819180',style:LineStyle.Dashed,labelBackgroundColor:'#263441'},horzLine:{visible:true,labelVisible:true,color:'#71819180',style:LineStyle.Dashed,labelBackgroundColor:'#263441'}},handleScroll:{mouseWheel:true,pressedMouseMove:true,horzTouchDrag:true,vertTouchDrag:false},handleScale:{axisPressedMouseMove:true,mouseWheel:true,pinch:true},kineticScroll:{touch:true,mouse:false}});
  const candles=chart.addSeries(CandlestickSeries,{borderVisible:false,priceLineVisible:true,priceLineStyle:LineStyle.Dotted,priceLineWidth:1,priceLineColor:c.green,lastValueVisible:false,upColor:c.green,downColor:c.red,wickUpColor:c.green,wickDownColor:c.red});
  const priceTagEl=document.createElement('div');
  priceTagEl.style.cssText='position:absolute;right:0;top:0;pointer-events:none;z-index:18;display:none;min-width:52px;padding:2px 5px;border-radius:3px 0 0 3px;color:#ffffff;font:700 10px/1.2 "JetBrains Mono",monospace;text-align:right;font-variant-numeric:tabular-nums;box-shadow:0 2px 6px rgba(0,0,0,0.4)';
  container.appendChild(priceTagEl);
  let lastPriceTagArgs=null;
  const formatCountdown=ms=>{const s=Math.max(0,Math.floor(ms/1000));return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};
  const renderPriceCountdownTag=()=>{
    if(!lastPriceTagArgs||!lastPriceTagArgs.bar){priceTagEl.style.display='none';return;}
    const {bar,tfMs,sessionDate,palette}=lastPriceTagArgs;
    const y=candles.priceToCoordinate(bar.close);
    const paneH=container.clientHeight||0;
    if(y==null||!Number.isFinite(y)||y<6||y>Math.max(20,paneH-24)){priceTagEl.style.display='none';return;}
    const isUp=bar.close>=bar.open;
    const bg=isUp?palette.green:palette.red;
    const nowMs=Date.now();
    const todayIst=new Date(nowMs+19800000).toISOString().slice(0,10);
    const barEndMs=bar.rawTime+tfMs;
    const showCd=sessionDate===todayIst&&nowMs>=bar.rawTime&&nowMs<barEndMs;
    priceTagEl.style.background=bg;
    priceTagEl.innerHTML=showCd?`<div>${number(bar.close)}</div><div style="font-size:9px;opacity:.92">${formatCountdown(barEndMs-nowMs)}</div>`:`<div>${number(bar.close)}</div>`;
    priceTagEl.style.display='block';
    const tagH=priceTagEl.offsetHeight||22;
    priceTagEl.style.transform=`translate3d(0, ${Math.round(y-tagH/2)}px, 0)`;
  };
  const priceTagTimer=setInterval(renderPriceCountdownTag,1000);
  chart.timeScale().subscribeVisibleLogicalRangeChange(()=>requestAnimationFrame(renderPriceCountdownTag));
  const seriesMarkers=createSeriesMarkers(candles,[]);
  const rulerPill=document.createElement('div');
  rulerPill.style.cssText='position:absolute;top:0;left:0;pointer-events:none;z-index:21;display:none;border-radius:6px;padding:7px 12px;color:#ffffff;font:600 12px/1.42 "JetBrains Mono",-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;text-align:center;box-shadow:0 8px 20px rgba(0,0,0,0.45);white-space:nowrap;font-variant-numeric:tabular-nums';
  container.appendChild(rulerPill);
  const ruler=new RulerPrimitive(rulerPill);
  candles.attachPrimitive(ruler);
  const rulesBox=document.createElement('div');
  rulesBox.className='tv-rules-overlay';
  rulesBox.style.display='none';
  container.appendChild(rulesBox);
  let rulesCollapsed=false;
  try{rulesCollapsed=localStorage.getItem('ob_rules_collapsed')==='1';}catch{}
  let lastRulesArgs=null,prevRulesHtml='';
  function renderRulesOverlay(args){
    if(args)lastRulesArgs=args;
    if(!lastRulesArgs||!lastRulesArgs.shown){rulesBox.style.display='none';return;}
    const {stock,raw,tf,obMode,showVol,evalAsOf}=lastRulesArgs;
    rulesBox.style.bottom=showVol?'142px':'34px';
    const evaluated=evaluateChartRules({
      bars1m:stock.bars,
      tfBars:raw,
      tfMinutes:tf,
      pdh:stock.pdh??null,
      pdl:stock.pdl??null,
      previousClose:stock.previousClose??null,
      direction:stock.direction,
      obMode,
      zones:displayedOrderBlocks(stock),
      dailyEma:stock.dailyEma??null,
      asOfMs:evalAsOf,
    });
    const dirCls=evaluated.side==='BULL'?'is-bull':'is-bear';
    const escHtml=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const statusCell=r=>{
      if(r.status==='pass')return '<span class="tv-rs tv-rs-pass" title="Passed">&#10004;</span>';
      if(r.status==='fail')return '<span class="tv-rs tv-rs-fail" title="Failed">&#10006;</span>';
      if(r.status==='pending')return '<span class="tv-rs tv-rs-pend" title="Pending before 1:00 PM IST">&#9203;</span>';
      return '<span class="tv-rs tv-rs-na">&mdash;</span>';
    };
    const allBadgeHtml=(()=>{
      if(evaluated.allRulesStatus==='pass')return ` <span class="tv-all-badge is-pass" title="All 4 core rules (PDHL, ORB, OB, Daily EMA) confirmed">&#10004; ${escHtml(evaluated.allRulesTimeIst)}</span>`;
      if(evaluated.allRulesStatus==='fail')return ` <span class="tv-all-badge is-fail" title="Core rules did not all confirm &#8804; 1:00 PM IST">&#10006;</span>`;
      if(evaluated.allRulesStatus==='pending')return ` <span class="tv-all-badge is-pend" title="Waiting on core rules before 1:00 PM IST">&#9203;</span>`;
      return '';
    })();
    const rowStCls=st=>st==='pass'?'is-pass':st==='fail'?'is-fail':st==='pending'?'is-pend':'is-na';
    const rawLabelMap={pdhl:'PDHL',orb:'ORB',ob:'OB',ema:'EMA',multiLevel:'A+',turnover:'Turnover'};
    const [pdhlR,orbR,obR,emaR]=evaluated.rows;
    const allTableRows=[pdhlR,orbR,obR,evaluated.multiLevelRule,evaluated.turnoverRule,emaR].filter(Boolean);
    const dailyEntry=ensureDailyBars(stock.symbol,{onReady:()=>{if(current?.symbol===stock.symbol&&lastRulesArgs?.shown)renderRulesOverlay();}});
    const mergedDaily=dailyEntry?.bars?mergeLiveDailyBar(dailyEntry.bars,stock):[];
    const rangeRule=evaluateRangeRule({dailyBars:mergedDaily,bars1m:stock.bars,sessionDate:stock.sessionDate,asOfMs:evalAsOf});
    const rangeRowCls=rangeRule.status==='inside'||rangeRule.status==='broken'?'is-pass':'is-na';
    const rangeRowHtml=`<tr class="${rangeRowCls} is-optional" title="${escHtml(rangeRule.title)}"><td class="r">Range</td><td class="c ${rangeRowCls}" style="font-size:10px;white-space:nowrap">${escHtml(rangeRule.text)}</td><td class="t ${rangeRowCls}">${escHtml(rangeRule.timeIst||'')}</td></tr>`;
    const bodyHtml=rulesCollapsed?'':`<table class="tv-rules-tbl"><thead><tr><th>Rule</th><th>Status</th><th>Time</th></tr></thead><tbody>${allTableRows.map(r=>{const sc=rowStCls(r.status);const opt=r.optional||r.key==='obClearance'?' is-optional':'';const lbl=rawLabelMap[r.key]||r.label;return `<tr class="${sc}${opt}"${r.title?` title="${escHtml(r.title)}"`:''}><td class="r">${escHtml(lbl)}</td><td class="c ${sc}">${statusCell(r)}</td><td class="t ${sc}">${escHtml(r.timeIst)}</td></tr>`;}).join('')}${rangeRowHtml}</tbody></table>`;
    const tfLabel=tf==='1D'||tf===1440?'1D':`${evaluated.tfMinutes}M`;
    const html=`<div class="tv-rules-head"><span class="tv-rules-title">RULES &middot; <b class="${dirCls}">${evaluated.side}</b> &middot; ${tfLabel}${allBadgeHtml}</span><button type="button" class="tv-rules-toggle" data-tv-rules-toggle title="${rulesCollapsed?'Expand rules table':'Collapse rules table'}">${rulesCollapsed?'+':'&minus;'}</button></div>${bodyHtml}`;
    if(html!==prevRulesHtml){rulesBox.innerHTML=html;prevRulesHtml=html;}
    rulesBox.style.display='block';
  }
  const obScoreBox=document.createElement('div');
  obScoreBox.className='tv-ob-score-overlay';
  obScoreBox.style.display='none';
  container.appendChild(obScoreBox);
  let obScoreCollapsed=false;
  try{obScoreCollapsed=localStorage.getItem('ob_score_collapsed')==='1';}catch{}
  let lastObScoreArgs=null,prevObScoreHtml='';
  function renderObScoreOverlay(args){
    if(args)lastObScoreArgs=args;
    if(!lastObScoreArgs||!lastObScoreArgs.shown){obScoreBox.style.display='none';return;}
    const {stock,raw,tf,showVol,evalAsOf}=lastObScoreArgs;
    obScoreBox.style.bottom=showVol?'142px':'34px';
    const priceScaleW=Math.max(52,Math.round(chart.priceScale('right')?.width?.()||62));
    obScoreBox.style.right=(priceScaleW+8)+'px';
    const scored=scoreChartOrderBlocks({
      bars1m:stock.bars,
      tfBars:raw,
      tfMinutes:tf,
      pdh:stock.pdh??null,
      pdl:stock.pdl??null,
      previousClose:stock.previousClose??null,
      direction:stock.direction,
      asOfMs:evalAsOf,
    });
    const sessionKey=stock.sessionDate||'';
    const triggerRefresh=()=>{if(lastObScoreArgs?.shown)renderObScoreOverlay();};
    const flowEntry=ensureSectorFlowBySymbol(sessionKey,{onReady:triggerRefresh});
    const timelineEntry=ensureSectorTimeline(sessionKey,{onReady:triggerRefresh});
    const resolvedSector=stock.sector||flowEntry?.map?.get(stock.symbol)?.sector||timelineEntry?.symbolSectorMap?.get(stock.symbol)||'';
    const dirCls=scored.side==='BULL'?'is-bull':'is-bear';
    const escHtml=v=>String(v??'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const markCell=(ok,tip)=>`<td class="c ${ok?'is-pass':'is-fail'}"${tip?` title="${escHtml(tip)}"`:''}><span class="tv-rs ${ok?'tv-rs-pass':'tv-rs-fail'}">${ok?'&#10004;':'&#10006;'}</span></td>`;
    const scoreCls=n=>n>=3?'is-score-3':n===2?'is-score-2':'is-score-low';
    const sectorCell=it=>{
      const meta=resolvedSector&&timelineEntry?lookupSectorRankAtTime(timelineEntry,{symbol:stock.symbol,sector:resolvedSector,closeTime:it.closeTime}):null;
      if(!meta)return '<td class="sec is-na">&mdash;</td>';
      const isBullSec=meta.polarity==='bullish';
      const absCr=Math.abs(meta.netFlowCr||0);
      const netTxt=`${isBullSec?'+':'\u2212'}\u20B9${absCr>0&&absCr<10?absCr.toFixed(1):Math.round(absCr).toLocaleString('en-IN')} cr`;
      const tip=`${meta.sector} \u00B7 ${isBullSec?'Bullish':'Bearish'} #${meta.rank}/${meta.total} (${netTxt}) at ${it.timeIst}`;
      return `<td class="sec ${isBullSec?'is-bull':'is-bear'}" title="${escHtml(tip)}">#${meta.rank}</td>`;
    };
    const bodyHtml=obScoreCollapsed?'':scored.items.length
      ?`<table class="tv-rules-tbl tv-obscore-tbl"><thead><tr><th>Alert</th><th>Confirm</th><th>&ge;1%</th><th>&le;1%</th><th>EMA</th><th>Sector</th><th>Score</th></tr></thead><tbody>${scored.items.map(it=>{const t1=it.nextLevelLabel!=null&&it.nextLevelDistPct!=null?`Next ${it.nextLevelLabel} ${it.nextLevelDistPct}% away`:'Open sky (>=1%)';const t2=`Candle ${it.candlePct}%`;const confirmCell=it.confirmStatus==='failed'?'<span class="tv-rs tv-rs-fail" title="Alert OB failed at candle close">Failed</span>':it.confirmStatus==='pending'?'<span class="rl-muted" title="Candle still forming">Pending</span>':escHtml(it.confirmTimeIst||it.timeIst||'—');return `<tr><td class="t">${escHtml(it.alertTimeIst||'—')}</td><td class="t">${confirmCell}</td>${markCell(it.cleared1Pct,t1)}${markCell(it.within1PctCandle,t2)}${markCell(it.emaTouch,'EMA 9/20 Touch')}${sectorCell(it)}<td class="s ${scoreCls(it.score)}">${it.score}/${it.maxScore}</td></tr>`;}).join('')}</tbody></table>`
      :`<div class="tv-obscore-empty">No OB &le; 1:00 PM</div>`;
    const html=`<div class="tv-rules-head"><span class="tv-rules-title">OB SCORE &middot; <b class="${dirCls}">${scored.side}</b> &middot; ${scored.tfMinutes}M</span><button type="button" class="tv-rules-toggle" data-tv-obscore-toggle title="${obScoreCollapsed?'Expand OB score table':'Collapse OB score table'}">${obScoreCollapsed?'+':'&minus;'}</button></div>${bodyHtml}`;
    if(html!==prevObScoreHtml){obScoreBox.innerHTML=html;prevObScoreHtml=html;}
    obScoreBox.style.display='block';
  }
  let rulerState={phase:'idle',anchor:null,end:null};
  const rulerPointFromEvent=(event,clampY=false)=>{
    if(!rulerBars.length)return null;
    const rect=container.getBoundingClientRect();
    const x=event.clientX-rect.left;
    let y=event.clientY-rect.top;
    const paneW=ruler.paneWidth||Math.max(0,container.clientWidth-52);
    const paneH=ruler.paneHeight||Math.max(0,container.clientHeight-28);
    if(x<0||x>paneW)return null;
    if(y<0||y>paneH){if(!clampY)return null;y=Math.max(0,Math.min(paneH-1,y));}
    const logical=chart.timeScale().coordinateToLogical(x);
    const idx=logical==null?rulerBars.length-1:Math.max(0,Math.min(rulerBars.length-1,Math.round(logical)));
    const price=candles.coordinateToPrice(y);
    if(!Number.isFinite(price))return null;
    return {idx,time:rulerBars[idx].time,rawTime:rulerBars[idx].rawTime,price};
  };
  const clearRuler=()=>{
    rulerState={phase:'idle',anchor:null,end:null};
    container.style.cursor='';
    ruler.setState(null,null,rulerBars);
  };
  // Inspect immediately on touch while the chart engine keeps owning pan/zoom.
  let candleReadout=null;
  function showCandleReadout(bar){const iso=bar?.time!=null?new Date(Number(bar.time)*1000).toISOString():'';const fullBar=bar?.open!=null?{...bar,volume:bar.volume??rawByChartTime.get(bar.time)?.volume??null,displayTime:currentIsDaily?iso.slice(0,10):iso.slice(11,16),isDaily:currentIsDaily}:null;if(onHover){onHover(fullBar);return;}if(!fullBar){if(candleReadout)candleReadout.hidden=true;return;}if(!candleReadout){candleReadout=document.createElement('output');candleReadout.className='card-candle-readout';candleReadout.setAttribute('aria-live','off');container.before(candleReadout);}candleReadout.hidden=false;candleReadout.textContent=(fullBar.isDaily?fullBar.displayTime:fullBar.displayTime+' IST')+' · O '+number(fullBar.open)+' H '+number(fullBar.high)+' L '+number(fullBar.low)+' C '+number(fullBar.close);}
  const touchInspect=event=>{if(event.pointerType==='mouse'||!event.isPrimary)return;const rect=container.getBoundingClientRect(),x=event.clientX-rect.left,logical=chart.timeScale().coordinateToLogical(x);if(logical==null)return;const bar=candles.dataByIndex(Math.round(logical));if(!bar||bar.close==null)return;chart.setCrosshairPosition(bar.close,bar.time,candles);showCandleReadout(bar);};  const inspectionEvents=new AbortController();let gesture=null,suppressClickUntil=0;
  container.addEventListener('pointerdown',event=>{if(!event.isPrimary)return;gesture={id:event.pointerId,x:event.clientX,y:event.clientY};touchInspect(event);},{passive:true,signal:inspectionEvents.signal});
  container.addEventListener('pointermove',event=>{if(gesture?.id===event.pointerId&&Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)>8)suppressClickUntil=performance.now()+450;touchInspect(event);if(rulerState.phase==='measuring'){const pt=rulerPointFromEvent(event,true);if(pt){rulerState.end=pt;ruler.setState(rulerState.anchor,rulerState.end,rulerBars);}}},{passive:true,signal:inspectionEvents.signal});
  for(const type of ['pointercancel','pointerleave'])container.addEventListener(type,()=>{gesture=null;showCandleReadout(null);},{passive:true,signal:inspectionEvents.signal});
  container.addEventListener('pointerup',()=>{gesture=null;},{passive:true,signal:inspectionEvents.signal});
  container.addEventListener('click',event=>{
    if(event.target?.closest?.('[data-tv-rules-toggle]')){
      event.preventDefault();event.stopImmediatePropagation();
      rulesCollapsed=!rulesCollapsed;
      try{localStorage.setItem('ob_rules_collapsed',rulesCollapsed?'1':'0');}catch{}
      renderRulesOverlay();
      return;
    }
    if(event.target?.closest?.('[data-tv-obscore-toggle]')){
      event.preventDefault();event.stopImmediatePropagation();
      obScoreCollapsed=!obScoreCollapsed;
      try{localStorage.setItem('ob_score_collapsed',obScoreCollapsed?'1':'0');}catch{}
      renderObScoreOverlay();
      return;
    }
    if(event.target?.closest?.('.tv-rules-overlay')||event.target?.closest?.('.tv-ob-score-overlay'))return;
    if(performance.now()<suppressClickUntil){event.preventDefault();event.stopImmediatePropagation();return;}
    if(rulerState.phase==='measuring'){
      const pt=rulerPointFromEvent(event,true);
      if(pt){rulerState={phase:'locked',anchor:rulerState.anchor,end:pt};container.style.cursor='';ruler.setState(rulerState.anchor,rulerState.end,rulerBars);}
      else{clearRuler();}
      event.preventDefault();event.stopImmediatePropagation();
      return;
    }
    if(event.shiftKey){
      const pt=rulerPointFromEvent(event,false);
      if(pt){rulerState={phase:'measuring',anchor:pt,end:pt};container.style.cursor='crosshair';ruler.setState(rulerState.anchor,rulerState.end,rulerBars);event.preventDefault();event.stopImmediatePropagation();}
      return;
    }
    if(rulerState.phase==='locked'){
      clearRuler();
      event.preventDefault();event.stopImmediatePropagation();
    }
  },{capture:true,signal:inspectionEvents.signal});
  container.addEventListener('click',event=>{event.stopPropagation();},{signal:inspectionEvents.signal});
  window.addEventListener('keydown',event=>{if(event.key==='Escape'&&rulerState.phase!=='idle'){clearRuler();event.preventDefault();event.stopImmediatePropagation();}},{capture:true,signal:inspectionEvents.signal});

  const vwap=chart.addSeries(LineSeries,{color:c.vwapPink,lineWidth:1,lineStyle:LineStyle.Solid,crosshairMarkerVisible:false,priceLineVisible:false,lastValueVisible:false});
  const ema9=chart.addSeries(LineSeries,{color:c.ema9,lineWidth:1,crosshairMarkerVisible:false,priceLineVisible:false,lastValueVisible:false,visible:false});
  const ema20=chart.addSeries(LineSeries,{color:c.ema20,lineWidth:1,crosshairMarkerVisible:false,priceLineVisible:false,lastValueVisible:false,visible:false});
  const volume=chart.addSeries(HistogramSeries,{priceFormat:{type:'volume'},priceLineVisible:false,lastValueVisible:false,visible:false},1);
  const volDelta=chart.addSeries(CandlestickSeries,{priceFormat:{type:'volume'},borderVisible:false,priceLineVisible:false,lastValueVisible:false,upColor:c.green,downColor:c.red,wickUpColor:c.green,wickDownColor:c.red,visible:false},1);
  volDelta.createPriceLine({price:0,color:'rgba(148,163,184,0.4)',lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:false,title:''});
  const setups=new SetupPrimitive(),indicators=new IndicatorPrimitive(),aPlusLabels=new APlusBodyLabelPrimitive(),cisdLevels=new CisdLevelsPrimitive(),rangeOverlay=new RangePrimitive();let annotationLines=[];candles.attachPrimitive(setups);candles.attachPrimitive(indicators);candles.attachPrimitive(aPlusLabels);candles.attachPrimitive(cisdLevels);candles.attachPrimitive(rangeOverlay);
  chart.subscribeCrosshairMove(param=>showCandleReadout(param.seriesData.get(candles)));
  function update(stock,nextOptions){
    current=stock;options=nextOptions;
    const palette=colors(),side=stock.direction,tf=options.timeframe??5,isDailyTf=(tf==='1D'||tf===1440);
    currentIsDaily=isDailyTf;
    const tfMs=isDailyTf?86400000:tf*60000;
    let raw=[];
    if(isDailyTf){
      const dailyEntry=ensureDailyBars(stock.symbol,{onReady:()=>{if(current?.symbol===stock.symbol&&(options.timeframe==='1D'||options.timeframe===1440))update(current,options);}});
      raw=mergeLiveDailyBar(dailyEntry?.bars||[],stock);
    }else{
      raw=aggregateBars(stock.bars,tf);
    }
    const bars=raw.map(b=>({...b,rawTime:b.time,time:chartTime(b.time)}));
    firstChartBarTime=bars[0]?.time??null;
    rulerBars=bars.map(b=>({time:b.time,rawTime:b.rawTime,volume:Number(b.volume)||0,close:b.close}));
    if(seriesKeyChanged(stock.symbol+'|'+tf+'|'+stock.sessionDate))clearRuler();
    function seriesKeyChanged(nextSeriesKey){return previousSeriesKey&&previousSeriesKey!==nextSeriesKey;}
    const filterBySide=!!options.filterObBySide;
    const obMode=options.obMode||'engine';
    const isLtfCisd=!isDailyTf&&tf<=5;
    const showObZones=!isDailyTf&&options.showZones!==false&&!isLtfCisd;
    const showCisd=!isDailyTf&&options.showCisd!==false&&isLtfCisd;
    const obClearance=!!options.obClearance,obMax1Pct=!!options.obMax1Pct,obEmaTouch=!!options.obEmaTouch;
    const obConfirmTimes=new Set();
    const aPlusByTime=new Map();
    if(showObZones){
      const smcSide=(filterBySide&&(side==='bullish'||side==='bearish'))?side:'both';
      const rawSmcHits=detectSmcObHits({bars1m:stock.bars,tfBars:raw,tfMinutes:tf,pdh:stock.pdh??null,pdl:stock.pdl??null,pdc:stock.previousClose??null,side:smcSide});
      const smcHits=filterSmcObHits(rawSmcHits,{obClearance,obMax1Pct,obEmaTouch});
      for(const h of smcHits)if(h.isAPlus)aPlusByTime.set(chartTime(h.time),h.side);
      if(obMode==='smc'){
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
    const cisd=showCisd?computeCisdSignals(bars):{breakCandles:new Map(),activeLevels:[]};
    cisdLevels.update(cisd.activeLevels);
    const seriesKey=stock.symbol+'|'+tf+'|'+stock.sessionDate,key=seriesKey+'|'+[showObZones,showCisd,obMode,filterBySide,obClearance,obMax1Pct,obEmaTouch,side,[...obConfirmTimes].join(','),[...cisd.breakCandles.entries()].map(([t,s])=>t+s).join(',')].join(':')+'|'+raw.map(b=>[b.time,b.open,b.high,b.low,b.close,b.volume].join(',')).join(';');
    const isNiftyChart=/^(NIFTY(\s*50)?|\^NSEI)$/i.test(String(stock.symbol||''));
    const showVwap=!isDailyTf&&(isNiftyChart?!!options.niftyShowVWAP:options.showVWAP!==false);
    const showEma=isDailyTf?true:(isNiftyChart?!!options.niftyShowEma:!!options.showEma);
    const volMode=options.volMode||'delta',showVol=!!options.showVolume;
    const styleKey=JSON.stringify([palette.light,side,showVwap,showEma,showVol,volMode,isDailyTf]);
    if(styleKey!==previousStyle){chart.applyOptions({layout:{background:{type:ColorType.Solid,color:palette.background},textColor:palette.light?palette.text:'#ffffff'},grid:{vertLines:{visible:false,color:palette.grid},horzLines:{visible:false,color:palette.grid}},timeScale:{timeVisible:!isDailyTf,borderColor:palette.light?'#e9edf1':'#1a1a1a'},crosshair:{vertLine:{visible:true,labelVisible:true,color:palette.light?'#8091a180':'#71819180',labelBackgroundColor:palette.light?'#e2e8f0':'#263441'},horzLine:{visible:true,labelVisible:true,color:palette.light?'#8091a180':'#71819180',labelBackgroundColor:palette.light?'#e2e8f0':'#263441'}},rightPriceScale:{visible:true,borderVisible:true,borderColor:palette.light?'#e9edf1':'#1a1a1a',scaleMargins:{top:.13,bottom:.08}}});
    candles.applyOptions({upColor:palette.green,wickUpColor:palette.green,downColor:palette.red,wickDownColor:palette.red});
    vwap.applyOptions({visible:showVwap,color:palette.vwapPink});ema9.applyOptions({visible:showEma,color:palette.ema9,lineWidth:1});ema20.applyOptions({visible:showEma,color:palette.ema20,lineWidth:1});volume.applyOptions({visible:showVol&&(volMode==='normal'||isDailyTf)});volDelta.applyOptions({visible:showVol&&volMode==='delta'&&!isDailyTf,upColor:palette.green,wickUpColor:palette.green,downColor:palette.red,wickDownColor:palette.red});const volPane=chart.panes?.()[1];if(volPane)volPane.setHeight(showVol?110:0);previousStyle=styleKey;}
    if(key!==previousKey){
      rawByChartTime=new Map(bars.map(b=>[b.time,b]));
      const dailyJustLoaded=isDailyTf&&previousSeriesKey===seriesKey&&previousRaw.length<=1&&raw.length>1;
      const visibleRange=(seriesKey===previousSeriesKey&&!dailyJustLoaded)?chart.timeScale().getVisibleLogicalRange():null;
      const from=(seriesKey===previousSeriesKey&&!dailyJustLoaded)?seriesUpdateStart(previousRaw,raw):null,vwapValues=isDailyTf?[]:vwapSeries(raw),ema9Points=emaSeries(bars,9),ema20Points=emaSeries(bars,20),deltaBars=isDailyTf?[]:computeVolDeltaBars(stock.bars,tf),candle=b=>{if(obConfirmTimes.has(b.time))return {time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,color:'#facc15',borderColor:'#facc15',wickColor:'#facc15'};const cisdSide=cisd.breakCandles.get(b.time);if(cisdSide==='bull')return {time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,color:'#00ffff',borderColor:'#00ffff',wickColor:'#00ffff'};if(cisdSide==='bear')return {time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,color:'#f8bbd0',borderColor:'#f8bbd0',wickColor:'#f8bbd0'};return {time:b.time,open:b.open,high:b.high,low:b.low,close:b.close};},vol=b=>({time:b.time,value:b.volume,color:b.close>=b.open?palette.green:palette.red});
      if(from==null){candles.setData(bars.map(candle));vwap.setData(isDailyTf?[]:vwapValues.map((value,i)=>({time:bars[i].time,value})));ema9.setData(ema9Points);ema20.setData(ema20Points);volume.setData(bars.map(vol));volDelta.setData(deltaBars);}
      else{for(let i=from;i<bars.length;i++){candles.update(candle(bars[i]));if(!isDailyTf)vwap.update({time:bars[i].time,value:vwapValues[i]});volume.update(vol(bars[i]));}ema9.setData(ema9Points);ema20.setData(ema20Points);if(!isDailyTf)volDelta.setData(deltaBars);}
      previousRaw=raw;
      if(seriesKey!==previousSeriesKey||dailyJustLoaded){
        const minBars=38;
        if(isDailyTf&&bars.length>minBars){
          const showCount=Math.min(bars.length,110);
          chart.timeScale().setVisibleLogicalRange({from:bars.length-showCount,to:bars.length+8});
        }else if(!isNiftyChart&&!options.isSideChart){
          const pad=Math.max(Math.round(bars.length*0.35),Math.ceil((minBars-bars.length)/2));
          chart.timeScale().setVisibleLogicalRange({from:-pad,to:bars.length-1+pad});
        }else if(bars.length<minBars){
          const pad=Math.ceil((minBars-bars.length)/2);
          chart.timeScale().setVisibleLogicalRange({from:-pad,to:bars.length-1+pad});
        }else{
          const gutter=Math.min(130,container.clientWidth*.28),extra=bars.length*gutter/Math.max(100,container.clientWidth-gutter);
          chart.timeScale().setVisibleLogicalRange({from:-1,to:bars.length+extra});
        }
      }
      else if(visibleRange)chart.timeScale().setVisibleLogicalRange(visibleRange);
      previousKey=key;previousSeriesKey=seriesKey;
    }
    const aPlusBars=bars.filter(b=>aPlusByTime.has(b.time)&&obConfirmTimes.has(b.time)).map(b=>({time:b.time,low:b.low,high:b.high,side:aPlusByTime.get(b.time)}));
    aPlusLabels.update(aPlusBars);
    const rawMarkers=Array.isArray(stock.confluenceMarkers)?stock.confluenceMarkers:[];
    const allFour=stock.allFourMarker&&Number.isFinite(stock.allFourMarker.time)?stock.allFourMarker:null;
    if(!isDailyTf&&(rawMarkers.length||allFour)&&bars.length){
      const mapped=[];
      for(const m of rawMarkers){
        const snappedMs=Math.floor(m.time/tfMs)*tfMs;
        const t=chartTime(snappedMs);
        const signalBar=bars.find(b=>b.time>=t)||bars.at(-1);
        const isBull=m.side==='BULL'||m.side==='bullish';
        mapped.push({time:signalBar.time,position:isBull?'belowBar':'aboveBar',color:'#facc15',shape:isBull?'arrowUp':'arrowDown',text:'4/4'});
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
    const chain=stock.derivatives?.optionChains?.find(c=>c.available&&c.expiry===options.oiExpiry),optionLevels=!isDailyTf&&options.showOptionOI&&chain?[...chain.putSupportStrikes.map(price=>({price,side:'put',label:'PUT OI '+chain.expiry})),...chain.callResistanceStrikes.map(price=>({price,side:'call',label:'CALL OI '+chain.expiry}))]:[];
    let ltfBoxLevels=null;
    if(!isDailyTf&&options.showRange!==false){
      const dEntry=ensureDailyBars(stock.symbol,{onReady:()=>{if(current?.symbol===stock.symbol&&!(options.timeframe==='1D'||options.timeframe===1440))update(current,options);}});
      if(dEntry?.bars?.length){
        const ltfRange=computeAjaxRange1D(dEntry.bars,{sessionDate:stock.sessionDate||null});
        if(ltfRange.activeBox)ltfBoxLevels={top:ltfRange.activeBox.top,bottom:ltfRange.activeBox.bottom};
      }
    }
    setups.update(stock,bars,showObZones&&obMode!=='smc',optionLevels,!isDailyTf&&options.showLevels!==false,filterBySide,!isDailyTf&&!!options.showPivots,!isDailyTf&&options.showOrb!==false,ltfBoxLevels);
    const rangeData=isDailyTf&&options.showRange!==false?computeAjaxRange1D(raw,{sessionDate:stock.sessionDate||null}):null;
    rangeOverlay._isDaily=isDailyTf;
    rangeOverlay.update(rangeData,isDailyTf&&options.showRange!==false);
    indicators.update(raw,isDailyTf?1440:tf,options.indicators,options.asOf??Math.min(Date.now(),(stock.lastCandleAt??stock.bars.at(-1).time)+60000));for(const line of annotationLines)candles.removePriceLine(line);annotationLines=(options.annotations||[]).map(note=>candles.createPriceLine({price:note.price,color:'#b39450',lineWidth:1,lineStyle:LineStyle.Dashed,axisLabelVisible:false,title:''}));
    const lastBar=bars.at(-1)||null;
    if(lastBar){
      candles.applyOptions({priceLineColor:lastBar.close>=lastBar.open?palette.green:palette.red});
      lastPriceTagArgs={bar:lastBar,tfMs,sessionDate:stock.sessionDate||'',palette};
      requestAnimationFrame(renderPriceCountdownTag);
    }else{
      lastPriceTagArgs=null;
      priceTagEl.style.display='none';
    }
    const evalAsOf=options.asOf??(stock.lastCandleAt!=null?stock.lastCandleAt+60000:undefined);renderRulesOverlay({shown:!!options.showRulesTable&&bars.length>0,stock,raw,tf,obMode,showVol,evalAsOf});renderObScoreOverlay({shown:!!options.showObScore&&!!options.showRulesTable&&bars.length>0,stock,raw,tf,showVol,evalAsOf});container.dataset.indicatorBars=String(indicators.data?.bars.length||0);container.dataset.indicatorVolumeAvailable=String(!!indicators.data?.volumeAvailable);container.dispatchEvent(new Event('orderbook-indicators'));container.dataset.optionOiLevels=String(optionLevels.length);
    container.dataset.theme=palette.light?'light':'dark';container.dataset.background=palette.background;container.dataset.symbol=stock.symbol;container.dataset.timeframe=String(tf);container.dataset.candles=String(bars.length);container.dataset.engine='TradingView Lightweight Charts 5.3.0';
    container.dataset.orderBlocks=String(displayedOrderBlocks(stock).length);container.dataset.activeOrderBlock=stock.zone?stock.zone.low+'–'+stock.zone.high:'';container.setAttribute('aria-label',stock.symbol+' price chart'+(stock.zone?', '+stock.zone.direction+' order block '+number(stock.zone.low)+' to '+number(stock.zone.high):', no active order block'));container.removeAttribute('title');
  }
  return {update,flush(){if(container.clientWidth&&container.clientHeight)chart.takeScreenshot(false,true);},fit(){if(!current)return;chart.priceScale('right').applyOptions({autoScale:true});const n=previousRaw.length,gutter=Math.min(130,container.clientWidth*.28);chart.timeScale().setVisibleLogicalRange({from:-1,to:n+n*gutter/Math.max(100,container.clientWidth-gutter)});},remove(){clearInterval(priceTagTimer);inspectionEvents.abort();candleReadout?.remove();candleReadout=null;priceTagEl.remove();rulerPill.remove();rulesBox.remove();obScoreBox.remove();candles.detachPrimitive(ruler);candles.detachPrimitive(setups);candles.detachPrimitive(indicators);candles.detachPrimitive(rangeOverlay);chart.remove();},chart,candles};
}
