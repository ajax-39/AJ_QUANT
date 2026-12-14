import {rankWindowStocks} from './window-engine.js';
let pending=null;
self.onmessage=event=>{let {id,stocks,end,phase,window}=event.data;
 if(phase==='start'){pending={id,stocks:[],end,window};return;}
 if(phase==='append'){if(pending?.id===id)pending.stocks.push(...stocks);return;}
 if(phase==='finish'){if(pending?.id!==id)return;({stocks,end,window}=pending);pending=null;}try{const analyzed=rankWindowStocks(stocks,window,end).map(({bars,structureBars,...stock})=>({...stock,barCount:bars.length}));self.postMessage({id,stocks:analyzed});}catch(error){self.postMessage({id,error:error.message});}};
