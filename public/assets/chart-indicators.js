const average=values=>values.reduce((sum,value)=>sum+value,0)/values.length;
export function calculateChartIndicators(input,intervalMinutes=5,asOf=Infinity){
 const step=intervalMinutes*60000,bars=input.filter(bar=>bar.time+step<=asOf),pivots=[],breaks=[],displacement=[],relativeVolume=[],gaps=[];let high=null,low=null,trend=null;
 for(let i=0;i<bars.length;i++){
  const bar=bars[i],knownAt=bar.time+step;
  if(i>=4){const center=i-2,pivot=bars[center],window=bars.slice(i-4,i+1),others=window.filter((_,at)=>at!==2);
   if(others.every(other=>pivot.high>other.high)){high={time:pivot.time,price:pivot.high,knownAt,broken:false};pivots.push({...high,side:'high'});}
   if(others.every(other=>pivot.low<other.low)){low={time:pivot.time,price:pivot.low,knownAt,broken:false};pivots.push({...low,side:'low'});}
  }
  const direction=high&&!high.broken&&bar.close>high.price?'bullish':low&&!low.broken&&bar.close<low.price?'bearish':null;
  if(direction){const level=direction==='bullish'?high:low;level.broken=true;breaks.push({time:bar.time,knownAt,from:level.time,price:level.price,direction,label:trend&&trend!==direction?'CHoCH':'BOS'});trend=direction;}
  if(i>=20){const prior=bars.slice(i-20,i),body=Math.abs(bar.close-bar.open),bodyMean=average(prior.map(other=>Math.abs(other.close-other.open))),range=bar.high-bar.low;
   if(bodyMean>0&&range>0&&body>=bodyMean*1.5&&body/range>=.6)displacement.push({time:bar.time,knownAt,price:bar.close>=bar.open?bar.high:bar.low,direction:bar.close>=bar.open?'bullish':'bearish',multiple:body/bodyMean});
   const volumes=prior.map(other=>other.volume),meanVolume=volumes.every(Number.isFinite)?average(volumes):null;if(meanVolume>0&&Number.isFinite(bar.volume))relativeVolume.push({time:bar.time,knownAt,price:bar.high,multiple:bar.volume/meanVolume,elevated:bar.volume/meanVolume>=1.5});
  }
  if(i>=2){const first=bars[i-2];if(bar.low>first.high)gaps.push({time:bar.time,knownAt,low:first.high,high:bar.low,direction:'bullish',active:true,end:null});else if(bar.high<first.low)gaps.push({time:bar.time,knownAt,low:bar.high,high:first.low,direction:'bearish',active:true,end:null});}
  for(const gap of gaps)if(gap.active&&bar.time>gap.time&&(gap.direction==='bullish'?bar.low<=gap.low:bar.high>=gap.high)){gap.active=false;gap.end=knownAt;}
 }
 return {pivots,breaks,displacement,relativeVolume,gaps,bars,intervalMinutes,asOf,volumeAvailable:relativeVolume.length>0};
}
