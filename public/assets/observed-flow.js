// Plot observed closes with one linear return scale. Missing minutes remain gaps.
export function observedFlowPoints(flow){
 if(!(flow?.baseline>0)||!Array.isArray(flow.times)||!Array.isArray(flow.closes))return [];
 const points=[{time:flow.start,value:0,breakBefore:false}];let previous=flow.start;
 for(let i=0;i<flow.times.length;i++){
  const time=flow.times[i]+60000,close=flow.closes[i];
  if(!Number.isFinite(time)||!(close>0)||time<=previous)continue;
  points.push({time,value:(close/flow.baseline-1)*100,breakBefore:time-previous>60000});previous=time;
 }
 return points;
}

// Preserve bucket extremes, endpoints and both sides of every missing interval.
export function sampleObservedFlow(points,budget=240){
 if(points.length<=budget||budget<4)return points;
 const selected=new Set([0,points.length-1]),buckets=Math.max(1,Math.floor((budget-2)/2)),size=Math.ceil((points.length-2)/buckets);
 for(let start=1;start<points.length-1;start+=size){let low=start,high=start;for(let i=start+1;i<Math.min(start+size,points.length-1);i++){if(points[i].value<points[low].value)low=i;if(points[i].value>points[high].value)high=i;}selected.add(low);selected.add(high);}
 for(let i=1;i<points.length;i++)if(points[i].breakBefore){selected.add(i-1);selected.add(i);}
 return [...selected].sort((a,b)=>a-b).map(i=>points[i]);
}

// The connector and visible endpoint use the exact same projected observation
// as the price path, including an isolated final candle after missing minutes.
export function observedFlowGeometry(points,x,y){
 let endpoint=null,previous='';const gaps=[];
 const path=points.map((point,i)=>{const px=x(point.time).toFixed(1),py=y(point.value).toFixed(1),position=px+','+py;if(i&&point.breakBefore)gaps.push('M'+previous+' L'+position);previous=position;if(i===points.length-1)endpoint={time:point.time,value:point.value,x:Number(px),y:Number(py)};return (!i||point.breakBefore?'M':'L')+position;}).join(' ');
 return {path,gapPath:gaps.join(' '),endpoint};
}

// Hit-test the same projected observations used to draw the SVG. Never bridge
// missing candles or extend a stock past its last available observation.
export function nearestObservedFlow(paths,x,y){
 let nearest=null,distance=Infinity;
 for(const path of paths){const p=path.points;if(!p.length||x<p[0].x||x>p.at(-1).x)continue;let lo=0,hi=p.length-1;while(hi-lo>1){const mid=(lo+hi)>>1;if(p[mid].x<x)lo=mid;else hi=mid;}const a=p[lo],b=p[hi];if(b.breakBefore&&x>a.x&&x<b.x)continue;const atY=a.y+(b.y-a.y)*Math.max(0,Math.min(1,(x-a.x)/(b.x-a.x||1))),d=Math.abs(atY-y);if(d<distance){distance=d;nearest=path.symbol;}}
 return nearest;
}
