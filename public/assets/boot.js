// Start route-critical work during HTML parsing, without an inline-script CSP exception.
(()=>{
 const read=(key,fallback)=>window.OrderbookStorage.get(key,fallback);
 const allowed=['home','terminal','orderblocks','liquidity','watchlist','journal','feedback','settings'],hash=location.hash.slice(1),view=allowed.includes(hash)?hash:'home',collapsed=read('sidebarCollapsed',true);
 document.documentElement.dataset.terminalLayout=read('scannerOptions',{}).layout||'classic';
 document.documentElement.dataset.theme=read('theme','dark')==='light'?'light':'dark';
 const request=(url,options)=>fetch(url,options).then(response=>({response,url}),error=>({error,url}));
 window.orderbookPreload={market:request('/api/market/board?window='+(read('scannerOptions',{}).layout==='responsive'&&['day','hour','15m'].includes(read('scannerOptions',{}).window)?read('scannerOptions',{}).window:'day')),overview:request('/api/market/overview')};
 if(view==='terminal'){
  for(const [href,rel,as] of [['/assets/source-terminal/feed.js','modulepreload'],['/assets/source-terminal/theme.js','preload','script'],['/assets/source-terminal/reference.css','preload','style'],['/assets/fonts/barlow-condensed-600.woff2','preload','font'],['/assets/fonts/barlow-condensed-700.woff2','preload','font']]){
   const link=document.createElement('link');link.href=href;link.rel=rel;if(as)link.as=as;if(as==='font'){link.type='font/woff2';link.crossOrigin='anonymous';}document.head.appendChild(link);
  }
 }
 const initialize=()=>{
  if(!document.body)return false;document.body.dataset.view=view;document.body.classList.toggle('sidebar-collapsed',collapsed);
  if(view!=='terminal')return true;if(document.readyState==='loading')return true;const frame=document.getElementById('source-terminal');if(!frame)return false;
  if(!frame.getAttribute('src')){frame.setAttribute('aria-busy','true');frame.src=frame.dataset.src;}return true;
 };
 document.addEventListener('DOMContentLoaded',initialize,{once:true});
 if(!initialize()){const observer=new MutationObserver(()=>{if(initialize())observer.disconnect();});observer.observe(document.documentElement,{childList:true,subtree:true});}
})();
