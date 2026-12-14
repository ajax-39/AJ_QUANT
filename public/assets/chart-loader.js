import {hydrateChartStock,peekChartStock} from './chart-data.js';
let chartModule,attempt=0;
export function preloadStockCharts(){return chartModule??=import(attempt?'./tv-chart.js?retry='+attempt:'./tv-chart.js').catch(error=>{attempt++;chartModule=null;throw error;});}
export function createStockChart(container,options){
 let chart=null,last=null,removed=false,pendingFit=false,renderedSymbol=null,generation=0,moduleTask=null,ready;
 const busy=value=>{container.classList.toggle('chart-loading',value);if(value)container.setAttribute('aria-busy','true');else container.removeAttribute('aria-busy');};
 function failure(error){
  chart?.remove();chart=null;moduleTask=null;renderedSymbol=null;busy(false);container.dataset.chartError='true';container.querySelector('.chart-load-error')?.remove();
  const notice=document.createElement('div');notice.className='chart-load-error';notice.setAttribute('role','status');
  const text=document.createElement('p');text.textContent=error.message||'Chart could not load.';const button=document.createElement('button');button.type='button';button.textContent='Retry chart';button.onclick=()=>{ready=refresh();};notice.append(text,button);container.appendChild(notice);
 }
 async function ensureModule(){if(chart)return null;return moduleTask??=preloadStockCharts();}
 function paint(stock,settings){chart.update(stock,settings);renderedSymbol=stock.symbol;if(pendingFit){pendingFit=false;chart.fit();}busy(false);delete container.dataset.chartError;}
 async function refresh(){
  const current=++generation,args=last;container.querySelector('.chart-load-error')?.remove();if(!args||args[0].symbol!==renderedSymbol)busy(true);
  try{const [module,full]=await Promise.all([ensureModule(),args?hydrateChartStock(args[0]):null]);if(removed||current!==generation)return;if(!chart&&module)chart=module.createStockChart(container,options);if(args){paint(full,args[1]);}else busy(false);return chart;}catch(error){if(!removed&&current===generation)failure(error);}
 }
 ready=refresh();
 return {get ready(){return ready;},update(stock,settings){last=[stock,settings];const cached=peekChartStock(stock);if(chart&&cached){generation++;container.querySelector('.chart-load-error')?.remove();paint(cached,settings);}else ready=refresh();},fit(){pendingFit=true;if(chart){chart.fit();pendingFit=false;}},flush(){chart?.flush();},remove(){removed=true;generation++;chart?.remove();container.querySelector('.chart-load-error')?.remove();busy(false);},get chart(){return chart?.chart;},get candles(){return chart?.candles;}};
}
