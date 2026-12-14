// A flow line measures movement since the actual session open, not an overnight gap.
export function sessionFlowPath(bars,steps=375,baseline=bars[0]?.open){
 if(!bars.length)return new Float64Array(steps+1);
 const open=baseline,start=bars[0].time,anchors=[{time:start,price:open},...bars.map(b=>({time:b.time+60000,price:b.close}))],end=anchors.at(-1).time,path=new Float64Array(steps+1);let i=0;
 for(let t=0;t<=steps;t++){const time=start+(end-start)*t/steps;while(i+1<anchors.length&&anchors[i+1].time<time)i++;const a=anchors[i],b=anchors[Math.min(i+1,anchors.length-1)],f=b.time===a.time?0:(time-a.time)/(b.time-a.time),price=a.price+(b.price-a.price)*f;path[t]=(price/open-1)*100;}
 path[0]=0;path[steps]=(bars.at(-1).close/open-1)*100;return path;
}
