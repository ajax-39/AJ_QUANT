// Score arithmetic and its explanation share this calculation. No OI is inferred.
const bounded=(value,max)=>Math.max(0,Math.min(max,Number.isFinite(value)?value:0));
export function calculateConviction({efficiency,normalizedMove,alignment,relativeVolume,choppy,volumeAvailable=true}){
 const directional=bounded(efficiency,1)*.65,displacement=bounded(normalizedMove/9,1)*.25;
 const vwap=volumeAvailable&&alignment ? .1 : 0,volume=volumeAvailable?bounded(relativeVolume,2)*6:0;
 const strength=bounded(directional+displacement+vwap,1),rawScore=strength*88+volume;
 return {strength,score:choppy?0:Math.round(bounded(rawScore,99)),rawScore,choppy:!!choppy,components:[
  {id:'efficiency',label:'Directional efficiency',points:directional*88,max:57.2,available:true},
  {id:'displacement',label:'Move relative to recent range',points:displacement*88,max:22,available:true},
  {id:'vwap',label:'VWAP alignment',points:vwap*88,max:8.8,available:volumeAvailable},
  {id:'volume',label:'Recent relative volume',points:volume,max:12,available:volumeAvailable},
 ]};
}

export function explainRanking(stock,stocks=[]){
 const bull=stock.direction==='bullish',volumeAvailable=stock.volume>0;
 const aligned=volumeAvailable&&Number.isFinite(stock.vwap)?(bull?stock.price>=stock.vwap:stock.price<=stock.vwap):null;
 const baseline=Number.isFinite(stock.directionalStrength);
 const side=stock.direction==='bullish'?'bullish':'bearish',eventKnown=stock.source!=='yahoo'&&typeof stock.eventRisk==='boolean';
 let selection=stock.analysis?.available===false?'Not ranked: '+stock.analysis.reason:stock.pick?'Selected as a top pick.':stock.choppy?'Excluded from ranked picks because the session is choppy.':stock.eventRisk?'Excluded because an event-risk flag was supplied.':!stock.zone?'No active order block matching the session direction.':null;
 if(!selection){const sectorPicks=stocks.filter(s=>s.pick&&s.direction===stock.direction&&s.sector===stock.sector).length;selection=sectorPicks>=2?'Two picks from this sector already fill the sector allowance.':'Other eligible stocks fill the three top-pick places on this side.';}
 if(stock.leader)selection='Current '+stock.direction+' leader #'+stock.leaderRank+'. '+(stock.zone?'An active order block is available.':'Awaiting a confirmed order block; no setup levels are available.')+(stock.choppy?' Session is choppy.':'')+(stock.eventRisk?' Supplied event-risk flag remains active.':'');
 return {selection,rankNote:stock.analysis?.available===false?'Selected-window analysis is unavailable; displayed OHLCV figures describe the available session.':stock.rank?`#${stock.rank} among non-choppy ${side} candidates. ${baseline?'Rank uses the move from the open divided by its average daily range.':'Daily-range baseline unavailable; rank uses the conviction fallback.'}`:'Choppy stocks have no directional rank.',checks:[
  {id:'trend',label:'Directional session',pass:!stock.choppy,note:stock.choppy?'Choppiness filter excludes this setup.':'Passed the session choppiness filter.'},
  {id:'zone',label:'Active order block',pass:!!stock.zone,note:stock.zone?'A completed five-minute structure break confirmed the active zone.':'No active, matching five-minute order block.'},
  {id:'vwap',label:'Price agrees with VWAP',pass:aligned,note:aligned===null?'Volume is unavailable; VWAP agreement is unconfirmed.':aligned?'Price is on the setup side of VWAP.':'Price is on the other side of VWAP.'},
  {id:'volume',label:'Recent volume above session average',pass:volumeAvailable?stock.relativeVolume>1:null,note:volumeAvailable?`${stock.relativeVolume.toFixed(2)}× the session average candle volume; not a multi-day volume comparison.`:'No usable traded volume.'},
  {id:'event',label:'Event-risk check',pass:eventKnown?!stock.eventRisk:null,note:eventKnown?(stock.eventRisk?'The supplied data flags an event risk.':'No event-risk flag in the supplied data.'):'This feed supplies no verified event calendar.'},
  {id:'oi',label:'Futures open-interest confirmation',pass:stock.derivatives?.futures?.available?stock.derivatives.futures.oiChange>0&&Math.sign(stock.derivatives.futures.priceChange)===(bull?1:-1):null,note:stock.derivatives?.futures?.available?stock.derivatives.futures.label+'; imported near-month price and matching-contract OI. Score weights are unchanged.':'This OHLCV score does not use futures OI or confirm buildup/covering.'},
 ]};
}
