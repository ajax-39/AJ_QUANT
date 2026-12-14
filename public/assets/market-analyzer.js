import {analyzeWindowStock} from './window-engine.js';
import {analyzeStock,rankAnalyzedStocks} from './engine.js';
export function createMarketAnalyzer(){
 let worker=null,workerFailed=false,current=null,queued=null,id=0;
 async function fallback(task){const stocks=[],cutoff=Math.max(0,...task.stocks.map(s=>s.bars.slice(0,task.end).at(-1)?.time??0));let start=performance.now();for(const stock of task.stocks){const analyzed=analyzeWindowStock({...stock,bars:stock.bars.slice(0,task.end)},task.window,cutoff);if(analyzed)stocks.push(analyzed);if(performance.now()-start>8){await new Promise(resolve=>setTimeout(resolve,0));start=performance.now();}}return rankAnalyzedStocks(stocks);}
 function complete(task,result,error){if(current!==task)return;current=null;if(error)task.reject(error);else task.resolve(result);if(queued){const next=queued;queued=null;run(next);}}
 async function sendInChunks(task,activeWorker){
  try{activeWorker.postMessage({id:task.id,phase:'start',end:task.end,window:task.window});for(let i=0;i<task.stocks.length;i+=16){if(current!==task||worker!==activeWorker)return;activeWorker.postMessage({id:task.id,phase:'append',stocks:task.stocks.slice(i,i+16)});if(i+16<task.stocks.length)await new Promise(resolve=>setTimeout(resolve,0));}if(current===task&&worker===activeWorker)activeWorker.postMessage({id:task.id,phase:'finish'});}
  catch(error){if(current!==task||worker!==activeWorker)return;workerFailed=true;activeWorker.terminate();worker=null;fallback(task).then(result=>complete(task,result),error=>complete(task,null,error));}
 }
 function run(task){
  current=task;
  if(!workerFailed&&typeof Worker!=='undefined'){
   try{
    if(!worker){worker=new Worker(new URL('./analysis-worker.js',import.meta.url),{type:'module'});worker.onmessage=e=>{if(current&&e.data.id===current.id){const task=current;if(e.data.error)fallback(task).then(result=>complete(task,result),error=>complete(task,null,error));else{const originals=new Map(task.stocks.map(stock=>[stock.symbol,stock]));complete(task,e.data.stocks.map(({barCount,...stock})=>({...stock,bars:originals.get(stock.symbol).bars.slice(0,barCount)})));}}};worker.onerror=event=>{event.preventDefault();workerFailed=true;worker?.terminate();worker=null;const task=current;if(task)fallback(task).then(result=>complete(task,result),error=>complete(task,null,error));};}
    sendInChunks(task,worker);return;
   }catch{workerFailed=true;worker?.terminate();worker=null;}
  }
  fallback(task).then(result=>complete(task,result),error=>complete(task,null,error));
 }
 return {analyze(stocks,end=Infinity,window='day'){return new Promise((resolve,reject)=>{const task={id:++id,stocks,end,window,resolve,reject};if(current){if(queued)queued.resolve(null);queued=task;}else run(task);});}};
}
