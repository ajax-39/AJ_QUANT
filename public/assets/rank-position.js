const symbolOf=stock=>stock.symbol??stock.s;
const groupOf=stock=>stock.direction??stock.g??stock.local?.direction;
const rankOf=stock=>stock.rank??stock.local?.rank??0;
// Layout reservations contain identities and ranks only. Prices/candles always
// come from the newest rows; a reservation cannot retain a stale stock object.
export function createRankPositionHold(){
 let focused=new Set(),context='',groups=new Map(),anchors=new Map(),pending=new Map();
 return {
  context(value){if(value!==context){context=value;groups.clear();anchors.clear();pending.clear();}},
  focus(symbols){const next=new Set(symbols);let released=false;for(const symbol of focused)if(!next.has(symbol)){released||=[...pending.values()].some(set=>set.has(symbol));for(const values of anchors.values())values.delete(symbol);}focused=next;for(const [key,rows] of groups){let held=anchors.get(key);if(!held)anchors.set(key,held=new Map());rows.forEach((row,index)=>{if(focused.has(row.symbol)&&!held.has(row.symbol))held.set(row.symbol,{index,rank:row.rank,group:row.group});});}return released;},
  order(key,rows,{candidates=rows,limit=rows.length,rank=rankOf}={}){
   let held=anchors.get(key);if(!held)anchors.set(key,held=new Map());const candidatesBySymbol=new Map(candidates.map(stock=>[symbolOf(stock),stock])),eligible=new Set(rows.map(symbolOf)),deferred=new Set();
   const reservations=[];
   for(const [symbol,anchor] of held){const stock=candidatesBySymbol.get(symbol);if(!focused.has(symbol)||!stock)continue;const index=rows.findIndex(row=>symbolOf(row)===symbol);if(groupOf(stock)===anchor.group&&rank(stock)!==anchor.rank&&index!==anchor.index){reservations.push({stock,index:Math.min(anchor.index,Math.max(0,limit-1))});eligible.add(symbol);deferred.add(symbol);}}
   const count=Math.min(limit,eligible.size),result=Array(count),reserved=new Set(reservations.map(item=>symbolOf(item.stock)));
   for(const item of reservations.sort((a,b)=>a.index-b.index)){let index=Math.min(item.index,count-1);while(result[index]&&index<count)index++;if(index<count)result[index]=item.stock;}
   const moving=rows.filter(stock=>!reserved.has(symbolOf(stock)));let index=0;for(let i=0;i<count;i++)if(!result[i])result[i]=moving[index++];
   const ordered=result.filter(Boolean);groups.set(key,ordered.map(stock=>({symbol:symbolOf(stock),rank:rank(stock),group:groupOf(stock)})));pending.set(key,deferred);
   for(const [index,stock]of ordered.entries()){const symbol=symbolOf(stock);if(focused.has(symbol)&&!held.has(symbol))held.set(symbol,{index,rank:rank(stock),group:groupOf(stock)});}
   return ordered;
  },
  pending(symbol){return focused.has(symbol)&&[...pending.values()].some(set=>set.has(symbol));},
  get symbols(){return [...focused];}
 };
}
export const rankPositions=createRankPositionHold();
export function setRankInspection(symbols,enabled=true){const changed=rankPositions.focus(enabled?symbols:[]);if(changed&&typeof window!=='undefined')window.dispatchEvent(new Event('orderbook-rank-layout'));return changed;}
export function rankPositionNote(symbol){return rankPositions.pending(symbol)?'Position held while rank changes · data stays live':'';}
