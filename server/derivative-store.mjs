import {readFile,writeFile,mkdir,readdir,rename} from 'node:fs/promises';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {validateDerivativeSnapshot,futuresBuildup,optionPositioning,oiAccumulationZone} from '../public/assets/derivatives.js';
const zip=promisify(gzip),unzip=promisify(gunzip);
export class DerivativeStore{
 constructor(root){this.root=root;this.snapshots=[];this.symbolIndex=new WeakMap();this.revision=0;this.queue=Promise.resolve();this.ready=this.load();}
 async load(){try{for(const file of (await readdir(this.root)).filter(f=>/^[a-f0-9]{64}\.json\.gz$/.test(f))){const snapshot=validateDerivativeSnapshot(JSON.parse(await unzip(await readFile(path.join(this.root,file)))));this.snapshots.push({...snapshot,hash:file.slice(0,64)});}this.snapshots.sort((a,b)=>a.at-b.at);this.revision=this.snapshots.length;}catch(e){if(e.code!=='ENOENT')this.error=e.message;}}
 import(input){const job=this.queue.then(async()=>{await this.ready;const normalized=validateDerivativeSnapshot(input),bytes=Buffer.from(JSON.stringify(normalized)),hash=createHash('sha256').update(bytes).digest('hex');if(this.snapshots.some(s=>s.hash===hash))return this.status();await mkdir(this.root,{recursive:true});const file=path.join(this.root,hash+'.json.gz');await writeFile(file+'.tmp',await zip(bytes));await rename(file+'.tmp',file);this.snapshots.push({...normalized,hash});this.snapshots.sort((a,b)=>a.at-b.at);this.revision++;this.error=null;return this.status();});this.queue=job.catch(()=>{});return job;}
 status(){return {provider:'validated-file',available:!!this.snapshots.length,revision:this.revision,error:this.error||null,snapshots:this.snapshots.map(s=>({kind:s.kind,source:s.source,reference:s.reference,at:s.at,contracts:s.contracts.length,expectedContracts:s.expectedContracts??null,missingContracts:s.expectedContracts==null?null:s.expectedContracts-s.contracts.length,oiUnits:[...new Set(s.contracts.map(c=>c.oiUnit))],expiries:[...new Set(s.contracts.map(c=>c.expiry))].sort(),complete:s.complete,coverageValidation:'Imported expected count and completeness declaration; exchange-listed contract coverage is not independently verified',verified:false})),units:'Underlying quantity after explicit lot-size conversion',provenance:'Imported capture; schema validation does not verify exchange origin'};}
 hasSymbol(snapshot,symbol){let symbols=this.symbolIndex.get(snapshot);if(!symbols){symbols=new Set(snapshot.contracts.map(c=>c.symbol));this.symbolIndex.set(snapshot,symbols);}return symbols.has(symbol);}
 view(symbol,{start,end}){
  const futures=this.snapshots.filter(s=>s.kind==='futures'&&this.hasSymbol(s,symbol)),after=futures.filter(s=>s.at<=end&&s.at>=end-60000).at(-1),before=after?futures.filter(s=>s.source===after.source&&s.at<=start&&s.at>=start-60000).at(-1):null;
  const futuresResult=futuresBuildup(before,after,symbol,{now:end,maxAgeMs:60000});
  const options=this.snapshots.filter(s=>s.kind==='options'&&s.at<=end&&s.at>=end-120000&&this.hasSymbol(s,symbol)).at(-1);
  const expiries=options?[...new Set(options.contracts.filter(c=>c.symbol===symbol).map(c=>c.expiry))].sort():[];
  return {futures:futuresResult.available?{...futuresResult,timeAlignment:{startOffsetMs:before.at-start,endOffsetMs:after.at-end,toleranceMs:60000}}:futuresResult,accumulation:oiAccumulationZone(before,after,symbol),optionExpiries:expiries,optionChains:expiries.map(expiry=>optionPositioning(options,symbol,expiry,{now:end})),context:{start,end,historical:true,label:'Imported snapshots aligned to the selected analysis window'}};
 }
}
