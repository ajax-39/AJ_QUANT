import {createHash} from 'node:crypto';
import {marketContentKey} from './market-content.mjs';
import {analyzeWindowStock} from '../public/assets/window-engine.js';
import {parentPort} from 'node:worker_threads';
import {analyzeStock,rankAnalyzedStocks,aggregateBars} from '../public/assets/engine.js';
import {selectAnalysisWindow} from '../public/assets/analysis-options.js';
parentPort.on('message',({id,stocks,window='day',cutoff})=>{
 try{
  cutoff??=Math.max(...stocks.map(s=>s.bars.at(-1).time));
  const keys=new Map(stocks.map(stock=>[stock.symbol,createHash('sha256').update(JSON.stringify([stock.source,window,marketContentKey(stock)])).digest('hex')]));
  const contentKey=createHash('sha256').update(JSON.stringify([window,cutoff,[...keys]])).digest('hex');
  const rows=stocks.map(stock=>analyzeWindowStock(stock,window,cutoff));rankAnalyzedStocks(rows);
  const visual={},metadata=rows.map(stock=>{
   const raw=stocks.find(s=>s.symbol===stock.symbol),selection=selectAnalysisWindow(raw,window,cutoff),{bars,structureBars,...rest}=stock;
   const selected=stock.leader||stock.pick||stock.rank>0&&stock.rank<=20;
   visual[stock.symbol]={flow:selection.available?{start:selection.start,baseline:selection.baseline,times:selection.bars.map(b=>b.time),closes:selection.bars.map(b=>b.close)}:null,bars:selected?aggregateBars(raw.bars,5):[raw.bars[0],raw.bars.at(-1)]};
   const step=Math.max(1,Math.ceil(raw.bars.length/45)),spark=raw.bars.filter((_,i)=>i%step===0).map(b=>b.close);if(spark.at(-1)!==raw.bars.at(-1).close)spark.push(raw.bars.at(-1).close);
   return {...rest,chartKey:keys.get(stock.symbol),bars:stock.leader||stock.pick?aggregateBars(raw.bars,5):raw.bars.length>1?[raw.bars[0],raw.bars.at(-1)]:raw.bars,spark,historyState:'summary',lastCandleAt:raw.bars.at(-1).time,barIntervalMinutes:stock.leader||stock.pick?5:1,visualSelected:selected};
  });
  parentPort.postMessage({id,rows:metadata,visual,cutoff,contentKey});
 }catch(error){parentPort.postMessage({id,error:error.message});}
});
