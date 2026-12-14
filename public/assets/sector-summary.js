export function summarizeSectors(stocks){
 const groups=new Map();
 for(const stock of stocks){
  const sector=groups.get(stock.sector)||{name:stock.sector,sum:0,count:0,measured:0,up:0,down:0,flat:0,unknown:0,strengthSum:0,strengthCount:0,members:[],returns:[]};
  if(Number.isFinite(stock.change)){sector.sum+=stock.change;sector.measured++;sector.returns.push(stock.change);sector[stock.change>0?'up':stock.change<0?'down':'flat']++;}else sector.unknown++;
  if(Number.isFinite(stock.directionalStrength)){sector.strengthSum+=stock.directionalStrength;sector.strengthCount++;}
  sector.count++;sector.members.push(stock);groups.set(stock.sector,sector);
 }
 return rankSectors([...groups.values()].map(sector=>{const values=sector.returns.sort((a,b)=>a-b),middle=Math.floor(values.length/2);return {...sector,change:sector.measured?sector.sum/sector.measured:null,median:values.length?(values.length%2?values[middle]:(values[middle-1]+values[middle])/2):null,strength:sector.strengthCount?sector.strengthSum/sector.strengthCount:null,direction:sector.up>sector.down?'UP':sector.down>sector.up?'DOWN':'NEUTRAL',members:[...sector.members].sort((a,b)=>(Number.isFinite(b.change)-Number.isFinite(a.change))||(a.change??0)-(b.change??0)||a.symbol.localeCompare(b.symbol))};}));
}
export function visibleSectors(sectors,expanded){return expanded?sectors:sectors.filter((_,i)=>i<3||i>=sectors.length-3);}

export function sectorMetricValue(sector,metric='change'){const value=sector[metric==='strength'?'strength':metric==='median'?'median':'change'];return Number.isFinite(value)?value:null;}
export function rankSectors(sectors,metric='change'){return [...sectors].sort((a,b)=>{const av=sectorMetricValue(a,metric),bv=sectorMetricValue(b,metric);return Number(bv!=null)-Number(av!=null)||(bv??0)-(av??0)||a.name.localeCompare(b.name);});}
