import {mkdir,readFile,writeFile,rename,readdir} from 'node:fs/promises';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import path from 'node:path';
const zip=promisify(gzip),unzip=promisify(gunzip),datePattern=/^\d{4}-\d{2}-\d{2}$/;
export class SessionStore{
 constructor(root){this.root=root;this.queue=Promise.resolve();this.states=new Map();this.error=null;}
 record(snapshot,rankings=null,rankAsOf=null){const work=this.queue.then(()=>this.append(snapshot,rankings,rankAsOf));this.queue=work.catch(error=>{this.error=error.message;});return work;}
 async list(){try{return (await readdir(this.root,{withFileTypes:true})).filter(e=>e.isDirectory()&&datePattern.test(e.name)).map(e=>e.name).sort().reverse();}catch(e){if(e.code==='ENOENT')return [];throw e;}}
 folder(date){if(!datePattern.test(date))throw Error('Invalid session date');return path.join(this.root,date);}
 async manifest(date){try{return JSON.parse(await readFile(path.join(this.folder(date),'index.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return {version:1,date,captures:[]};throw e;}}
 async append(snapshot,rankings=null,rankAsOf=null){
  if(!snapshot.sessionDate||!snapshot.stocks.length)return null;
  const date=snapshot.sessionDate,folder=this.folder(date),manifest=await this.manifest(date);let state=this.states.get(date);
  if(!state){state=manifest.captures.length?await this.replay(date):{stocks:[]};this.states.set(date,state);}
  const old=new Map(state.stocks.map(s=>[s.symbol,s])),changes=[];
  for(const stock of snapshot.stocks){const previous=old.get(stock.symbol),prior=new Map(previous?.bars.map(b=>[b.time,b])||[]),bars=stock.bars.filter(b=>JSON.stringify(b)!==JSON.stringify(prior.get(b.time))),{bars:ignored,...metadata}=stock,{bars:ignored2,...oldMetadata}=previous||{};
   if(!previous||bars.length||JSON.stringify(metadata)!==JSON.stringify(oldMetadata))changes.push({symbol:stock.symbol,metadata,bars,barTimes:stock.bars.map(b=>b.time)});
  }
  const present=new Set(snapshot.stocks.map(s=>s.symbol)),removed=[...old.keys()].filter(s=>!present.has(s));
  const analysisVersion=rankings?'2.0.3':null;if(!changes.length&&!removed.length&&(manifest.captures.at(-1)?.analysisVersion??null)===analysisVersion)return null;
  const asOf=Math.max(...snapshot.stocks.map(s=>s.bars.at(-1).time)),payload={version:1,source:snapshot.source,sessionDate:date,revision:snapshot.revision,asOf,capturedAt:Date.now(),status:snapshot.status,analysisVersion,rankAsOf,rankings,changes,removed};
  const bytes=Buffer.from(JSON.stringify(payload)),hash=createHash('sha256').update(bytes).digest('hex'),file=String(manifest.captures.length).padStart(6,'0')+'-'+hash.slice(0,12)+'.json.gz';
  await mkdir(folder,{recursive:true});await writeFile(path.join(folder,file+'.tmp'),await zip(bytes));await rename(path.join(folder,file+'.tmp'),path.join(folder,file));
  const item={file,hash,asOf,capturedAt:payload.capturedAt,revision:snapshot.revision,stocks:snapshot.stocks.length,analysisVersion,rankAsOf,rankings};manifest.captures.push(item);
  await writeFile(path.join(folder,'index.json.tmp'),JSON.stringify(manifest));await rename(path.join(folder,'index.json.tmp'),path.join(folder,'index.json'));
  this.states.clear();this.states.set(date,structuredClone(snapshot));this.error=null;return item;
 }
 async replay(date,index=Infinity){
  const manifest=await this.manifest(date),stocks=new Map();let latest=null;
  for(const [i,capture]of manifest.captures.entries()){
   if(i>index)break;if(!/^\d{6}-[a-f0-9]{12}\.json\.gz$/.test(capture.file))throw Error('Invalid capture path');
   const bytes=await unzip(await readFile(path.join(this.folder(date),capture.file)));if(createHash('sha256').update(bytes).digest('hex')!==capture.hash)throw Error('Capture integrity check failed');
   const delta=JSON.parse(bytes);for(const symbol of delta.removed)stocks.delete(symbol);
   for(const change of delta.changes){const rows=new Map(stocks.get(change.symbol)?.bars.map(b=>[b.time,b])||[]);for(const bar of change.bars)rows.set(bar.time,bar);stocks.set(change.symbol,{...change.metadata,bars:change.barTimes.map(time=>{const row=rows.get(time);if(!row)throw Error('Capture candle missing');return row;})});}latest=delta;
  }
  if(!latest)throw Error('No recorded captures for this selection.');
  return {source:latest.source,sessionDate:date,revision:latest.revision,stocks:[...stocks.values()],status:latest.status,recording:{asOf:latest.asOf,capturedAt:latest.capturedAt,index:Math.min(index,manifest.captures.length-1),historical:true,label:'Recorded provider snapshot; no reconstructed intraday history'}};
 }
}
