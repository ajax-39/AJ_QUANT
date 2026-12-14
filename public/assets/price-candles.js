import {inspectionAttributes} from './chart-inspection.js';
import {vwapSeries} from './engine.js';
import {formatNumber} from './format.js';

// A price-only plot uses the same card shell without manufacturing setup levels.
export function priceCandles(stock,{width=240,height=80,fontSize=10}={}){
 const bars=stock.bars,low=Math.min(...bars.map(b=>b.low)),high=Math.max(...bars.map(b=>b.high)),margin=(high-low||high*.001||1)*.05,pmin=low-margin,pmax=high+margin;
 const top=14,bottom=Math.max(top+8,height-5),right=Math.max(25,width-64),pitch=(right-5)/Math.max(24,bars.length),offset=Math.max(0,24-bars.length),x=i=>5+(offset+i+.5)*pitch,y=p=>top+(pmax-p)/(pmax-pmin)*(bottom-top);
 let markup='<svg class="price-only-chart" viewBox="0 0 '+width+' '+height+'" '+inspectionAttributes(bars.map((b,i)=>[x(i),y(b.close),'Observed candle '+(i+1)+' · O '+formatNumber(b.open)+' H '+formatNumber(b.high)+' L '+formatNumber(b.low)+' C '+formatNumber(b.close)]),'Observed candles and VWAP; awaiting order-block confirmation')+'>';
 for(const fraction of [.25,.5,.75])markup+='<path class="price-grid" d="M4 '+(top+fraction*(bottom-top))+'H'+right+'"/>';
 const vw=vwapSeries(bars);markup+='<path class="price-vwap" d="'+vw.map((value,i)=>(i?'L':'M')+x(i).toFixed(2)+','+y(value).toFixed(2)).join(' ')+'"/>';
 bars.forEach((b,i)=>{const cls=b.close>=b.open?'price-up':'price-down',body=Math.max(.8,pitch*.6);markup+='<line class="'+cls+'" x1="'+x(i)+'" x2="'+x(i)+'" y1="'+y(b.high)+'" y2="'+y(b.low)+'"/><rect class="'+cls+'" x="'+(x(i)-body/2)+'" y="'+Math.min(y(b.open),y(b.close))+'" width="'+body+'" height="'+Math.max(.8,Math.abs(y(b.close)-y(b.open)))+'"/>';});
 const last=bars.at(-1).close,labelY=Math.max(top+fontSize,Math.min(bottom,y(last)+fontSize/3));
 markup+='<text class="price-label" x="'+(right+4)+'" y="'+labelY+'" style="font-size:'+fontSize+'px">'+formatNumber(last)+'</text><text class="price-status" x="4" y="'+Math.min(top-3,fontSize)+'" style="font-size:'+fontSize+'px">Awaiting OB</text></svg>';
 return {markup,pmin,pmax,yT:top,yB:bottom};
}
