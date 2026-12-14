// Capture the visible reading order at opening; minute updates must not re-deal it.
export function createDetailNavigation(stocks,symbol,{symbols=stocks.map(s=>s.symbol),label='Stocks'}={}){
 const available=new Set(stocks.map(s=>s.symbol)),seen=new Set();
 const list=[];
 for(const candidate of symbols){if(typeof candidate==='string'&&available.has(candidate)&&!seen.has(candidate)){list.push(candidate);seen.add(candidate);}}
 if(available.has(symbol)&&!seen.has(symbol))list.unshift(symbol);
 return {symbols:list,label};
}
export function detailNavigationState(context,stocks,selected){
 const available=new Set(stocks.map(s=>s.symbol)),symbols=(context?.symbols||[]).filter(s=>available.has(s));
 const index=symbols.indexOf(selected);
 return {symbols,index,total:symbols.length,label:context?.label||'Stocks',previous:index>0?symbols[index-1]:null,next:index>=0&&index<symbols.length-1?symbols[index+1]:null};
}
