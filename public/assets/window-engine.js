import {analyzeStock,rankAnalyzedStocks,setupLevels} from './engine.js';
import {selectAnalysisWindow} from './analysis-options.js';
export function analyzeWindowStock(stock,window='day',cutoff=stock.bars.at(-1)?.time){
 const selection=selectAnalysisWindow(stock,window,cutoff),{bars,...analysis}=selection;
 const session=analyzeStock(stock);
 if(!session)return null;
 const result=selection.available&&window!=='day'?analyzeStock({...stock,bars,analysisBaseline:selection.baseline}):session;
 const zone=session.zones.filter(z=>z.active&&z.direction===result.direction).at(-1)||null;
 return {...result,bars:stock.bars,zones:session.zones,structureBars:session.structureBars,zone,...setupLevels(stock.bars,zone),ladder:zone===session.zone?session.ladder:[],analysis:{...analysis,zoneBasis:'Full-session completed five-minute structure; the scanner window changes return/ranking inputs'},flowReturn:selection.available?(selection.bars.at(-1).close/selection.baseline-1)*100:null};
}
export function rankWindowStocks(stocks,window='day',end=Infinity){
 const sliced=stocks.map(s=>({...s,bars:s.bars.slice(0,end)})),cutoff=Math.max(0,...sliced.map(s=>s.bars.at(-1)?.time??0));
 return rankAnalyzedStocks(sliced.map(s=>analyzeWindowStock(s,window,cutoff)).filter(Boolean));
}
