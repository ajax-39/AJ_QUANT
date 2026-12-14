const cache=new Map(),hydrated=new WeakMap();
export function loadChartStock(stock){
 if(stock.historyState!=='summary')return Promise.resolve(stock);
 const key=[stock.chartKey||stock.boardToken,stock.symbol].join(':'),window=stock.analysis?.window||'day';
 if(cache.has(key))return cache.get(key);
 const query=new URLSearchParams({symbol:stock.symbol,window,token:stock.boardToken});
 const pending=fetch('/api/market/stock?'+query).then(async response=>{const data=await response.json();if(!response.ok)throw Error(data.error||'Chart history unavailable');if(!data.stock||data.stock.symbol!==stock.symbol)throw Error('Chart response does not match the selected stock.');return data.stock;}).catch(error=>{cache.delete(key);throw error;});
 cache.set(key,pending);while(cache.size>64)cache.delete(cache.keys().next().value);return pending;
}
export function peekChartStock(stock){return stock.historyState!=='summary'?stock:hydrated.get(stock)||null;}
export async function hydrateChartStock(stock){const result=await loadChartStock(stock),sameContent=!stock.chartKey||stock.chartKey===result.chartKey,current=stock.historyState==='summary'?{...result,...(sameContent?stock:{}),boardToken:result.boardToken??stock.boardToken,bars:result.bars,barIntervalMinutes:1,historyState:'full',derivatives:sameContent?(stock.derivatives??result.derivatives):result.derivatives}:result;hydrated.set(stock,current);return current;}
