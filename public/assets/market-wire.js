// Versioned, lossless candle transport. JSON remains the default public API.
export const MARKET_MEDIA_TYPE='application/vnd.orderbook.market-v1';
const fields=['time','open','high','low','close','volume'],prices=fields.slice(1,5),magic=0x314d424f;
export function encodeMarket(market){
 let size=0;
 const stocks=market.stocks.map(stock=>{
  const bars=stock.bars,origin=bars[0]?.time??0;
  const time32=bars.every(b=>Number.isSafeInteger(b.time-origin)&&b.time>=origin&&b.time-origin<=0xffffffff);
  const price32=bars.every(b=>prices.every(key=>Number.isFinite(b[key])&&Math.fround(b[key])===b[key]));
  const extra=bars.map(b=>Object.fromEntries(Object.entries(b).filter(([key])=>!fields.includes(key))));
  const descriptor={count:bars.length,offset:size,origin,timeBytes:time32?4:8,priceBytes:price32?4:8};
  size+=bars.length*(descriptor.timeBytes+4*descriptor.priceBytes+8);
  return {...stock,bars:descriptor,...(extra.some(b=>Object.keys(b).length)?{candleExtras:extra}:{})};
 });
 const header=new TextEncoder().encode(JSON.stringify({...market,stocks})),bytes=new Uint8Array(8+header.length+size),view=new DataView(bytes.buffer);
 view.setUint32(0,magic,true);view.setUint32(4,header.length,true);bytes.set(header,8);
 for(let i=0;i<stocks.length;i++){
  const d=stocks[i].bars,bars=market.stocks[i].bars;let offset=8+header.length+d.offset;
  for(const field of fields)for(const b of bars){const width=field==='time'?d.timeBytes:field==='volume'?8:d.priceBytes;
   if(field==='time'&&width===4)view.setUint32(offset,b.time-d.origin,true);
   else if(width===4)view.setFloat32(offset,b[field],true);else view.setFloat64(offset,b[field],true);offset+=width;
  }
 }
 return bytes;
}
function* decodeMarketPhases(buffer){
 const view=new DataView(buffer);if(view.byteLength<8||view.getUint32(0,true)!==magic)throw Error('Unsupported market response.');
 const length=view.getUint32(4,true),start=8+length;if(start>view.byteLength)throw Error('Incomplete market header.');
 const market=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,8,length)));
 if(!Array.isArray(market.stocks))throw Error('Invalid market stock list.');
 for(const stock of market.stocks){
  const d=stock.bars;
  if(!Number.isSafeInteger(d?.count)||d.count<0||!Number.isSafeInteger(d.offset)||d.offset<0||![4,8].includes(d.timeBytes)||![4,8].includes(d.priceBytes)||!Number.isFinite(d.origin))throw Error('Invalid candle descriptor.');
  const size=d.count*(d.timeBytes+4*d.priceBytes+8);let offset=start+d.offset;
  if(offset+size>view.byteLength)throw Error('Incomplete market candles.');
  const bars=Array.from({length:d.count},(_,i)=>({...stock.candleExtras?.[i]}));
  for(const field of fields)for(const b of bars){const width=field==='time'?d.timeBytes:field==='volume'?8:d.priceBytes;
   b[field]=field==='time'&&width===4?d.origin+view.getUint32(offset,true):width===4?view.getFloat32(offset,true):view.getFloat64(offset,true);offset+=width;
  }
  stock.bars=bars;delete stock.candleExtras;yield;
 }
 return market;
}
export function decodeMarket(buffer){const phases=decodeMarketPhases(buffer);let step;do{step=phases.next();}while(!step.done);return step.value;}
async function decodeMarketProgressive(buffer){const phases=decodeMarketPhases(buffer);let start=performance.now(),step;do{step=phases.next();if(!step.done&&performance.now()-start>6){await new Promise(resolve=>setTimeout(resolve,0));start=performance.now();}}while(!step.done);return step.value;}
export async function readMarketResponse(response){
 return (response.headers.get('content-type')||'').includes(MARKET_MEDIA_TYPE)?decodeMarketProgressive(await response.arrayBuffer()):response.json();
}
