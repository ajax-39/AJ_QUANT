// A single server timer owns provider refreshes, independently of connected users.
export function startMarketScheduler(market,{now=Date.now,setTimer=setTimeout,clearTimer=clearTimeout,onError=()=>{}}={}){
 let timer=null,stopped=false;
 async function tick(){try{await market.ready;if(stopped)return;await market.ensureFresh();}catch(error){onError(error);}finally{if(!stopped){const next=market.status().fetchPolicy.nextCheckAt;timer=setTimer(tick,Math.max(1000,Math.min(2147483647,next-now())));timer.unref?.();}}}
 tick();return ()=>{stopped=true;if(timer!==null)clearTimer(timer);};
}
