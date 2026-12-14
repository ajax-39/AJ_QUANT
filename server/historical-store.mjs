import {mkdir,readFile,writeFile,rename,readdir} from 'node:fs/promises';
import path from 'node:path';
import {gzipSync,gunzipSync} from 'node:zlib';
import {scanCoverage} from './coverage.mjs';
import {createHash} from 'node:crypto';
export class HistoricalStore{
 constructor(directory){this.directory=directory;this.queue=Promise.resolve();}
 file(date){if(!/^\d{4}-\d{2}-\d{2}$/.test(date))throw Error('Choose a valid session date');return path.join(this.directory,date+'.json.gz');}
 async list(){await this.queue;try{return (await readdir(this.directory)).filter(name=>/^\d{4}-\d{2}-\d{2}\.json\.gz$/.test(name)).map(name=>name.slice(0,10)).sort().reverse();}catch(error){if(error.code==='ENOENT')return [];throw error;}}
 async get(date){await this.queue;const snapshot=JSON.parse(gunzipSync(await readFile(this.file(date))));const coverage=snapshot.status?.coverage;if(!Array.isArray(coverage?.missingSymbols)){if(coverage?.complete!==true)throw Error('Historical coverage metadata is incomplete; refresh provider data to recapture this session.');snapshot.status.coverage={...coverage,missingSymbols:[],percent:100};}return snapshot;}
 save(groups,universe){this.queue=this.queue.catch(()=>{}).then(async()=>{await mkdir(this.directory,{recursive:true});for(const [date,rows]of groups){const file=this.file(date);let retained=[];try{retained=JSON.parse(gunzipSync(await readFile(file))).stocks;}catch(error){if(error.code!=='ENOENT')throw error;}const stocks=[...new Map([...retained,...rows].map(stock=>[stock.symbol,stock])).values()].filter(stock=>universe.some(def=>def[0]===stock.symbol));if(!stocks.length)continue;const revision='history-'+createHash('sha256').update(JSON.stringify(stocks)).digest('hex').slice(0,24),snapshot={source:'yahoo',sessionDate:date,revision,stocks,history:{kind:'historical-candles',retrievedAt:Math.max(...stocks.map(s=>s.fetchedAt)),membership:'Current F&O universe; historical membership has not been verified',label:'Historical candles recalculated at review time; not a recorded intraday ranking'},status:{marketHours:false,session:{state:'historical',label:'Historical candles '+date},coverage:scanCoverage(universe,stocks.map(stock=>stock.symbol)),source:'yahoo'}};await writeFile(file+'.tmp',gzipSync(JSON.stringify(snapshot)));await rename(file+'.tmp',file);}});return this.queue;}
}
