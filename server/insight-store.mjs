import {mkdir,readFile,writeFile,rename} from 'node:fs/promises';
import path from 'node:path';
import {marketChanges,summarizeMarketRow} from '../public/assets/market-events.js';

export class InsightStore{
 constructor(directory){this.file=path.join(directory,'market-changes.json');this.baseline=[];this.events=[];this.lastKey='';this.error=null;this.queue=Promise.resolve();this.ready=this.load();}
 async load(){try{const value=JSON.parse(await readFile(this.file,'utf8'));if(value.version!==1||!Array.isArray(value.baseline)||!Array.isArray(value.events))throw Error('Invalid change-feed cache');this.baseline=value.baseline;this.events=value.events.slice(-500);this.lastKey=value.lastKey||'';}catch(error){if(error.code!=='ENOENT')this.error='Earlier change history is unavailable; the next scan establishes a fresh baseline.';}}
 observe(rows,key,observedAt=Date.now()){
  const task=this.queue.then(async()=>{await this.ready;if(!rows.length||key===this.lastKey)return;
   const usable=rows.filter(row=>row.analysis?.available!==false),changes=marketChanges(this.baseline,usable,{observedAt}),known=new Set(this.events.map(event=>event.id));
   this.events.push(...changes.filter(event=>!known.has(event.id)));this.events=this.events.slice(-500);
   const baseline=new Map(this.baseline.filter(row=>row.sessionDate===rows[0].sessionDate).map(row=>[row.symbol,row]));for(const row of usable)baseline.set(row.symbol,summarizeMarketRow(row));this.baseline=[...baseline.values()];this.lastKey=key;
   await mkdir(path.dirname(this.file),{recursive:true});await writeFile(this.file+'.tmp',JSON.stringify({version:1,baseline:this.baseline,events:this.events,lastKey:key}));await rename(this.file+'.tmp',this.file);this.error=null;
  });this.queue=task.catch(error=>{this.error='Change feed could not be saved: '+error.message;});return task;
 }
 async list({after=0,limit=100}={}){await this.ready;await this.queue;const items=this.events.filter(event=>event.observedAt>after).reverse();return {items:items.slice(0,limit),total:items.length,hasMore:items.length>limit,baselineReady:this.baseline.length>0,error:this.error,label:'Changes observed between genuine completed provider sweeps; Day rankings. Missing intervals are not reconstructed.'};}
}
