import {setRankInspection} from './rank-position.js';
export function createInspectionState(report){
 const reasons=new Map();let previous='';
 function publish(){const symbols=[...new Set(reasons.values())].sort(),key=JSON.stringify(symbols);if(key!==previous){previous=key;report(symbols);}}
 return {set(reason,symbol){if(typeof symbol==='string'&&symbol)reasons.set(reason,symbol);else reasons.delete(reason);publish();},reset(){reasons.clear();publish();},get symbols(){return [...new Set(reasons.values())];}};
}
let enabled=true;
const state=createInspectionState(symbols=>{setRankInspection(symbols,enabled);if(globalThis.parent!==globalThis)globalThis.parent.postMessage({type:'orderbook-inspecting',symbols},location.origin);});
export const setInspectionReason=(reason,symbol)=>state.set(reason,symbol);
export const resetInspection=()=>state.reset();
export function enableRankInspection(value){enabled=value===true;setRankInspection(state.symbols,enabled);}
