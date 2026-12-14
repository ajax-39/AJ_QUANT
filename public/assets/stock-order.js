export function sortStocks(stocks,mode='score'){
 const ascending=mode.endsWith('-asc')||mode==='symbol',key=mode.split('-')[0],field={score:'score',change:'change',rr:'rr',symbol:'symbol'}[key]||'score';
 return [...stocks].sort((a,b)=>{if(field==='symbol')return a.symbol.localeCompare(b.symbol)*(ascending?1:-1);const av=Number(a[field]),bv=Number(b[field]),aKnown=Number.isFinite(av)&&(field!=='rr'||av>0),bKnown=Number.isFinite(bv)&&(field!=='rr'||bv>0);if(aKnown!==bKnown)return aKnown?-1:1;const order=aKnown?(ascending?av-bv:bv-av):0;return order||a.symbol.localeCompare(b.symbol);});
}
