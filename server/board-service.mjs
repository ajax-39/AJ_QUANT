import {Worker} from 'node:worker_threads';
import {ANALYSIS_WINDOWS} from '../public/assets/analysis-options.js';
export function sharedBoardCutoff(stocks){
 const latest=Math.max(0,...stocks.map(s=>s.bars.at(-1).time)),recent=stocks.filter(s=>s.bars.at(-1).time>=latest-60000);
 if(!recent.length)return latest;
 const times=recent.map(s=>new Set(s.bars.filter(b=>b.time>=latest-60000).map(b=>b.time)));
 const hasLatest=times.filter(set=>set.has(latest)).length;
 if(hasLatest===times.length)return latest;
 const hasPrev=times.filter(set=>set.has(latest-60000)).length;
 return hasPrev>hasLatest?latest-60000:latest;
}
export class BoardService{
 constructor(market){this.market=market;this.cache=new Map();this.snapshots=new Map();this.queue=Promise.resolve();this.nextId=0;}
 async analyze(snapshot,{window='day',asOf}={}){
  if(!Object.hasOwn(ANALYSIS_WINDOWS,window))throw Error('Unknown analysis window');
  if(asOf!=null&&(!Number.isSafeInteger(asOf)||asOf<1e12))throw Error('Invalid analysis end timestamp');
  const cutoff=asOf??sharedBoardCutoff(snapshot.stocks),key=JSON.stringify([snapshot.sessionDate,snapshot.revision,window,cutoff,snapshot.recording?.capturedAt]);
  if(this.cache.has(key))return this.cache.get(key);
  const task=this.queue.then(()=>new Promise((resolve,reject)=>{
   if(!snapshot.stocks.length){resolve({rows:[],visual:{},cutoff});return;}
   const worker=new Worker(new URL('./board-worker.mjs',import.meta.url)),id=++this.nextId;
   const finish=(error,result)=>{worker.removeAllListeners();worker.terminate().catch(()=>{});error?reject(error):resolve(result);};
   worker.once('message',result=>result.error?finish(Error(result.error)):finish(null,result));worker.once('error',error=>finish(error));worker.once('exit',code=>finish(Error('Analysis worker exited: '+code)));
   worker.postMessage({id,stocks:snapshot.stocks.map(stock=>({...stock,bars:stock.bars.filter(bar=>bar.time<=cutoff)})).filter(stock=>stock.bars.length),window,cutoff});
  }));this.queue=task.catch(()=>{});this.cache.set(key,task);
  task.catch(()=>this.cache.delete(key));while(this.cache.size>3)this.cache.delete(this.cache.keys().next().value);return task;
 }
 async board(options={},snapshot=this.market.snapshot()){
  const result=await this.analyze(snapshot,options),context={v:2,date:snapshot.sessionDate,source:snapshot.source??null,revision:snapshot.revision,window:options.window||'day',asOf:result.cutoff,kind:snapshot.recording?'recorded':snapshot.history?'historical':'live',index:snapshot.recording?.index??null,capturedAt:snapshot.recording?.capturedAt??null,contentKey:result.contentKey??null},token='v2.'+Buffer.from(JSON.stringify(context)).toString('base64url');
  this.snapshots.delete(token);this.snapshots.set(token,{snapshot,result,context});while(this.snapshots.size>4)this.snapshots.delete(this.snapshots.keys().next().value);
  const availableCount=result.rows.filter(s=>s.analysis.available).length;
  let debug=null;
  if(result.rows.length&&availableCount<result.rows.length){
   const reasonCounts=new Map();
   let minFirst=Infinity,maxLast=0;
   for(const row of result.rows){
    if(row.bars?.[0]?.time)minFirst=Math.min(minFirst,row.bars[0].time);
    if(row.lastCandleAt)maxLast=Math.max(maxLast,row.lastCandleAt);
    if(row.analysis?.available===false){const r=row.analysis.reason||'Unknown';reasonCounts.set(r,(reasonCounts.get(r)||0)+1);}
   }
   debug={minFirst:Number.isFinite(minFirst)?minFirst:null,maxLast:maxLast||null,reasons:[...reasonCounts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,3).map(([reason,count])=>({reason,count}))};
  }
  return {kind:'board',analyzed:true,provider:this.market.provider?.descriptor||null,source:snapshot.source,revision:snapshot.revision,sessionDate:snapshot.sessionDate,status:snapshot.status,recording:snapshot.recording,token,analysis:{contentKey:result.contentKey,window:options.window||'day',cutoff:result.cutoff,available:availableCount,total:result.rows.length,...(debug?{debug}:{})},stocks:result.rows};
 }
 pinned(token){const entry=this.snapshots.get(token);if(!entry)throw Object.assign(Error('This board revision expired; refresh the board.'),{status:409});return entry.snapshot;}
 async resolve(token,requested={}){
  let entry=this.snapshots.get(token),context=entry?.context;
  if(!context){
   try{
    if(typeof token!=='string'||token.length>2048)throw Error();
    if(token.startsWith('v2.'))context=JSON.parse(Buffer.from(token.slice(3),'base64url').toString('utf8'));
    else{const parts=token.split('|');if(parts.length!==5)throw Error();const [date,revision,window,asOf,capturedAt]=parts;context={v:2,date,revision,window,asOf:Number(asOf),source:null,kind:capturedAt!=='live'?'legacy-recorded':revision.startsWith('history-')?'historical':'live',capturedAt:capturedAt==='live'?null:Number(capturedAt)};}
    if(context.v!==2||!/^\d{4}-\d{2}-\d{2}$/.test(context.date)||!Object.hasOwn(ANALYSIS_WINDOWS,context.window)||!Number.isSafeInteger(context.asOf)||context.asOf<1e12||!['live','recorded','legacy-recorded','historical'].includes(context.kind)||context.source!==null&&!/^[a-z][a-z0-9-]{0,31}$/.test(context.source))throw Error();
   }catch{throw Object.assign(Error('Invalid board reference. Reload this session.'),{status:409});}
  }
  const options={window:requested.window||context.window,asOf:requested.asOf??context.asOf};
  if(!entry){
   let snapshot;
   if(context.kind==='recorded'||context.kind==='legacy-recorded'){
    if(!this.market.recorder)throw Object.assign(Error('Saved session recording is unavailable.'),{status:404});
    let index=context.index;if(context.kind==='legacy-recorded'){const manifest=await this.market.recorder.manifest(context.date);index=manifest.captures.findIndex(c=>c.capturedAt===context.capturedAt);}
    if(!Number.isSafeInteger(index)||index<0)throw Object.assign(Error('The selected session capture is unavailable.'),{status:404});
    snapshot=await this.market.recorder.replay(context.date,index);if(snapshot.recording.capturedAt!==context.capturedAt)throw Object.assign(Error('The selected session capture changed.'),{status:409});
   }else{snapshot=context.kind==='live'?this.market.snapshot():null;if(!snapshot||snapshot.sessionDate!==context.date){if(!this.market.historical)throw Object.assign(Error('Candles for this session are unavailable.'),{status:404});snapshot=await this.market.historical.get(context.date);}}
   if(context.source&&snapshot.source!==context.source)throw Object.assign(Error('The selected session belongs to a different data provider.'),{status:409});
   const board=await this.board(options,snapshot);entry=this.snapshots.get(board.token);return {...entry,options,token:board.token,recovered:true};
  }
  this.snapshots.delete(token);this.snapshots.set(token,entry);
  return {...entry,options,token,recovered:false};
 }
 async flow(options={},snapshot=this.market.snapshot(),analysis){
  const result=analysis??await this.analyze(snapshot,options);return {revision:snapshot.revision,sessionDate:snapshot.sessionDate,analysis:{contentKey:result.contentKey,window:options.window||'day',cutoff:result.cutoff},stocks:result.visual};
 }
 async detail(symbol,options={},snapshot=this.market.snapshot(),analysis){
  const result=analysis??await this.analyze(snapshot,options),row=result.rows.find(s=>s.symbol===symbol),raw=snapshot.stocks.find(s=>s.symbol===symbol);
  if(!row||!raw)throw Error('Stock is not in this session snapshot.');return {...row,bars:raw.bars.filter(bar=>bar.time<=result.cutoff),historyState:'full'};
 }
}
