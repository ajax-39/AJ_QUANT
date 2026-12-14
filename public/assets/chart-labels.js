// Shared placement for SVG/DOM and TradingView canvas annotations.
export function labelsIntersect(a,b,gap=2){return a.x<b.x+b.w+gap&&a.x+a.w+gap>b.x&&a.y<b.y+b.h+gap&&a.y+a.h+gap>b.y;}
export function layoutChartLabels(items,{width,height,padding=4,gap=3,obstacles=[]}={}){
 const placed=[],clamp=(v,a,b)=>Math.max(a,Math.min(v,b));
 for(const item of [...items].sort((a,b)=>(a.priority??0)-(b.priority??0)||a.y-b.y)){
  const {w,h}=item;if(![width,height,w,h,item.x,item.y].every(Number.isFinite)||w>width-2*padding||h>height-2*padding)continue;
  const occupied=[...obstacles,...placed],xs=[clamp(item.x,padding,width-w-padding),width-w-padding,padding];
  let best=null;
  for(const x of [...new Set(xs)]){
   const relevant=occupied.filter(r=>x<r.x+r.w+gap&&x+w+gap>r.x),ys=[clamp(item.y,padding,height-h-padding),padding,height-h-padding,...relevant.flatMap(r=>[r.y-h-gap,r.y+r.h+gap])];
   for(const rawY of ys){const y=clamp(rawY,padding,height-h-padding),box={...item,x,y};if(occupied.some(r=>labelsIntersect(box,r,gap)))continue;const cost=Math.abs(y-item.y)+Math.abs(x-item.x)*.15;if(!best||cost<best.cost)best={...box,cost};}
  }
  if(best){delete best.cost;placed.push(best);}
 }
 return placed;
}
