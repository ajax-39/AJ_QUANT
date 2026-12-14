// Keep each section in descending quoted price-change order, matching its destination cards.
export function orderFlowLanes(stocks){
 return [...stocks].sort((a,b)=>Number(b.g==='bull')-Number(a.g==='bull')||(b.c??b.p)-(a.c??a.p)||a.s.localeCompare(b.s));
}
// Presentation-only clipping. Raw bars and signed returns remain untouched.
export function constrainFlowY(y,zero,side){
 return side>0?Math.min(y,zero):Math.max(y,zero);
}
