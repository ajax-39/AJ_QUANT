// Opening-detail mode expands early time, while every price and tick timestamp stays unchanged.
const bound=value=>Math.max(0,Math.min(1,value));
export const flowTimeProject=(fraction,openingDetail=true)=>Math.pow(bound(fraction),openingDetail ? .6 : 1);
export const flowTimeUnproject=(fraction,openingDetail=true)=>Math.pow(bound(fraction),openingDetail ? 1/.6 : 1);
