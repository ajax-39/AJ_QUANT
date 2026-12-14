// Seeded synthetic candles, never presented as live exchange data.
import {SAMPLE_STOCK_UNIVERSE as universe} from './universe.js';

function random(seed){let a=seed>>>0;return()=>{a+=0x6D2B79F5;let t=a;t=Math.imul(t^t>>>15,t|1);t^=t+Math.imul(t^t>>>7,t|61);return((t^t>>>14)>>>0)/4294967296;};}
export function createSampleMarket(){
  const start=Date.parse('2026-09-30T09:15:00+05:30');
  return universe.map(([symbol,name,sector,finalPrice,change],index)=>{
    const rng=random(index*7793+2026),previousClose=finalPrice/(1+change/100);
    const bullish=change>=0;
    const bars=[];let previous=previousClose;
    const noise=Math.max(previousClose*.000008,previousClose*Math.abs(change)/100/375*1.6)*(index%11===10?4:1);
    for(let i=0;i<375;i++){
      const t=(i+1)/375;
      const trend=previousClose*(change/100)*(t*.92+Math.sin(t*Math.PI)*.08);
      const swing=Math.sin(i*.14+index)*noise*2+Math.sin(i*.043)*noise*2+previousClose*Math.abs(change)/100*.065*Math.sin(i*.065+index*.7);
      // Opposing candles and periodic displacement create testable structural zones.
      const cycle=i%23;
      const impulse=cycle===19?(bullish?1:-1)*noise*2.2:cycle===18?(bullish?-1:1)*noise*1.4:0;
      const close=Math.max(.01,previousClose+trend+swing+(rng()-.5)*noise+impulse);
      const open=previous;
      const wick=noise*(.2+rng()*.7);
      bars.push({time:start+i*60000,open,high:Math.max(open,close)+wick,low:Math.max(.001,Math.min(open,close)-wick),close,volume:Math.round((7000+rng()*23000)*(cycle===19?2.8:1)*(i<15?1.8:1))});previous=close;
    }
    return {symbol,name,sector,previousClose,eventRisk:symbol==='POLICYBZR',bars};
  });
}
