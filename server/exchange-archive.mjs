import {inflateRawSync} from 'node:zlib';
import {parseCSV} from '../public/assets/engine.js';
const crcTable=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
export function csvFromZip(bytes){
 let end=-1;for(let i=bytes.length-22;i>=Math.max(0,bytes.length-65557);i--)if(bytes.readUInt32LE(i)===0x06054b50){end=i;break;}
 if(end<0)throw Error('ZIP directory is missing.');if(bytes.readUInt16LE(end+4)||bytes.readUInt16LE(end+6))throw Error('Multi-volume ZIP is unsupported.');
 let offset=bytes.readUInt32LE(end+16);const count=bytes.readUInt16LE(end+10),files=[];
 for(let i=0;i<count;i++){
  if(offset+46>bytes.length||bytes.readUInt32LE(offset)!==0x02014b50)throw Error('Invalid ZIP entry.');
  const flags=bytes.readUInt16LE(offset+8),method=bytes.readUInt16LE(offset+10),crc=bytes.readUInt32LE(offset+16),compressed=bytes.readUInt32LE(offset+20),size=bytes.readUInt32LE(offset+24),names=bytes.readUInt16LE(offset+28),extra=bytes.readUInt16LE(offset+30),comment=bytes.readUInt16LE(offset+32),local=bytes.readUInt32LE(offset+42),name=bytes.subarray(offset+46,offset+46+names).toString('utf8');offset+=46+names+extra+comment;
  if(!/\.csv$/i.test(name))continue;if(flags&1||![0,8].includes(method)||size>128*1024*1024)throw Error('Unsupported ZIP encryption, compression or expanded size.');
  if(local+30>bytes.length||bytes.readUInt32LE(local)!==0x04034b50)throw Error('Invalid ZIP local header.');const start=local+30+bytes.readUInt16LE(local+26)+bytes.readUInt16LE(local+28);if(start+compressed>bytes.length)throw Error('Truncated ZIP content.');
  const data=method===8?inflateRawSync(bytes.subarray(start,start+compressed),{maxOutputLength:128*1024*1024}):bytes.subarray(start,start+compressed);if(data.length!==size)throw Error('ZIP size mismatch.');let checksum=0xffffffff;for(const value of data)checksum=crcTable[(checksum^value)&255]^(checksum>>>8);if(((checksum^0xffffffff)>>>0)!==crc)throw Error('ZIP integrity check failed.');files.push(data.toString('utf8'));
 }
 if(files.length!==1)throw Error('Choose an archive containing exactly one CSV.');return files[0];
}
export function parseExchangeEod(csv,{oiUnit,source='NSE (imported)',reference}={}){
 if(typeof reference!=='string'||!reference.trim())throw Error('An archive filename or source reference is required.');
 const input=parseCSV(csv),rows=[],skipped=[],seen=new Set();let date=null;
 const iso=value=>{if(!value)return null;const match=/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(value);if(match){const month=['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'].indexOf(match[2].toUpperCase());if(month<0)return null;value=match[3]+'-'+String(month+1).padStart(2,'0')+'-'+match[1].padStart(2,'0');}if(!/^\d{4}-\d{2}-\d{2}$/.test(value))return null;const parsed=Date.parse(value+'T12:00:00Z');return Number.isFinite(parsed)&&new Date(parsed).toISOString().slice(0,10)===value?value:null;};
 for(const [index,r]of input.entries()){
  const value=(...keys)=>{for(const key of keys){const v=r[key.toLowerCase()];if(v!=null&&String(v).trim()!=='')return String(v).trim();}return null;};
  const type=value('FinInstrmTp','INSTRUMENT')??(value('SctySrs','SERIES')==='EQ'?'STK':null),cash=['STK','EQ','EQUITY'].includes(type),future=['STF','IDF','FUTSTK','FUTIDX'].includes(type),option=['STO','IDO','OPTSTK','OPTIDX'].includes(type);
  if(!cash&&!future&&!option){skipped.push({row:index+2,reason:'Unsupported instrument type'});continue;}
  if(cash&&value('SctySrs','SERIES')&&value('SctySrs','SERIES')!=='EQ'){skipped.push({row:index+2,reason:'Non-EQ cash series'});continue;}
  if(!cash&&!['contracts','underlying'].includes(oiUnit))throw Error('Declare the archive OI unit; units are never inferred.');
  const businessDate=iso(value('TradDt','BizDt','TIMESTAMP')),symbol=value('TckrSymb','SYMBOL'),expiry=cash?null:iso(value('FininstrmActlXpryDt','XpryDt','EXPIRY_DT')),close=Number(value('ClsPric','CLOSE')),oi=cash?null:Number(value('OpnIntrst','OPEN_INT')),lotSize=cash?1:Number(value('NewBrdLotQty','LOT_SIZE'));
  if(!businessDate||!cash&&!expiry||!/^[A-Z0-9&._-]{1,35}$/.test(symbol||'')||value('ClsPric','CLOSE')==null||!Number.isFinite(close)||close<0)throw Error('Invalid date, symbol or closing price at CSV row '+(index+2));
  if(!cash&&(expiry<businessDate||value('OpnIntrst','OPEN_INT')==null||!Number.isSafeInteger(oi)||oi<0||!Number.isSafeInteger(lotSize)||lotSize<=0))throw Error('Invalid expiry, OI or lot size at CSV row '+(index+2));
  if(date&&businessDate!==date)throw Error('An EOD archive must contain one business date.');date=businessDate;
  const side=value('OptnTp','OPTION_TYP'),strike=option?Number(value('StrkPric','STRIKE_PR')):null;
  if(option&&(!['CE','PE'].includes(side)||!(strike>0)))throw Error('Invalid option side/strike at CSV row '+(index+2));
  const key=[symbol,expiry,option?side:'',strike].join('|');if(seen.has(key))throw Error('Duplicate archive contract '+key);seen.add(key);
  const oiUnderlying=cash?null:oi*(oiUnit==='contracts'?lotSize:1);if(!cash&&!Number.isSafeInteger(oiUnderlying))throw Error('OI conversion overflow');
  rows.push({symbol,expiry,kind:cash?'equity':option?'options':'futures',side:option?side==='CE'?'call':'put':null,strike,close,oi,oiUnit:cash?null:oiUnit,lotSize,oiUnderlying});
 }
 if(!rows.length)throw Error('No supported records in archive.');
 return {version:1,dataType:'eod',source,reference:reference.trim(),date,rows,skipped,label:'Exchange end-of-day statistics; not live or intraday snapshots',verified:false};
}
export function reconcileEod(archive,snapshot){
 if(archive.date!==snapshot.sessionDate)return {available:false,reason:'Archive and provider session dates differ.',archiveDate:archive.date,providerDate:snapshot.sessionDate,rows:[]};
 const quotes=new Map(snapshot.stocks.map(s=>[s.symbol,s])),rows=archive.rows.filter(r=>r.kind==='equity'&&quotes.has(r.symbol)).map(r=>{const last=quotes.get(r.symbol).bars.at(-1);return {symbol:r.symbol,exchangeClose:r.close,lastMinuteClose:last.close,lastMinuteTime:last.time,difference:last.close-r.close,differencePercent:r.close?(last.close/r.close-1)*100:null};});
 return {available:!!rows.length,reason:rows.length?null:'No matching cash-equity EOD records. Futures and options closes are different instruments and are not reconciled to cash quotes.',date:archive.date,rows,label:'Cash EOD close vs last observed minute close. Different closing conventions can explain discrepancies; no prices are automatically corrected.'};
}
