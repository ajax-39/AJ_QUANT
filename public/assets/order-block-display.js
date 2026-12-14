export const orderBlockKey=zone=>zone?[zone.direction,zone.time,zone.formedTime??zone.confirmedTime].join(':'):null;
import {setupLevels} from './engine.js';
const displayCache=new WeakMap();
export function displayedOrderBlocks(stock,historyLimit=Infinity){
 const cached=displayCache.get(stock);if(cached?.limit===historyLimit)return cached.zones;
 const currentKey=orderBlockKey(stock.zone),history=(stock.zones||[]).filter(z=>orderBlockKey(z)!==currentKey).slice(-historyLimit),zones=stock.zone?[...history,stock.zone]:history,sessionEnd=stock.bars.at(-1)?.time+60000;
 const shown=zones.map(zone=>{const current=orderBlockKey(zone)===currentKey,confirmedTime=zone.confirmedTime??(zone.formedTime??zone.time)+300000;return {...zone,current,confirmedTime,levels:setupLevels(stock.bars,zone),endTime:current?sessionEnd:Math.min(zone.nextTime??sessionEnd,zone.invalidatedTime??sessionEnd,sessionEnd)};}).sort((a,b)=>a.confirmedTime-b.confirmedTime);
 displayCache.set(stock,{limit:historyLimit,zones:shown});return shown;
}
