import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
const require=createRequire(import.meta.url);
const {chromium}=require(process.env.PLAYWRIGHT_MODULE||'playwright-core');
const fs=require('node:fs/promises');
const path=require('node:path');
const assert=require('node:assert/strict');
const root=fileURLToPath(new URL('../public/',import.meta.url));
(async()=>{
 const browser=await chromium.launch({...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{}),headless:true});
 try{
  for(const viewport of [{width:1440,height:1000},{width:390,height:844}]){
   const page=await browser.newPage({viewport});const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await page.route('http://orderblock.test/**',async route=>{const url=new URL(route.request().url());if(url.pathname==='/'){await route.fulfill({contentType:'text/html',body:'<!doctype html><html><head><link rel="stylesheet" href="/assets/responsive-terminal.css"><link rel="stylesheet" href="/assets/terminal-interaction.css"><style>:root{--bg:white;--ink:black;--hair:#ccc;--bull:green;--bear:red;--f-ui:Arial;--f-num:monospace}*{box-sizing:border-box}body{margin:0}</style></head><body></body></html>'});return;}const file=path.join(root,url.pathname);await route.fulfill({contentType:file.endsWith('.css')?'text/css':'text/javascript',body:await fs.readFile(file)});});
   await page.goto('http://orderblock.test/');
   await page.evaluate(async()=>{const {nativeTerminal}=await import('/assets/responsive-terminal.js');window.terminal=nativeTerminal;const start=Date.UTC(2026,11,1,3,45);window.day=['ALPHA','BETA'].map((symbol,i)=>({symbol,name:symbol,sector:'BANK',direction:i?'bearish':'bullish',change:i?-1:1,score:60,rank:1,leader:true,leaderRank:1,price:100,zone:null,stop:null,target1:null,zones:[],bars:[],flowReturn:i?-1:1,analysis:{available:true,window:'day',start,end:start+120000},flow:{start,baseline:100,times:[start,start+60000],closes:[100,i?99:101]}}));terminal.setOptions({layout:'responsive',benchmark:false});terminal.render(day,{});});
   await page.waitForSelector('.nr-path');const initial=await page.locator('.nr-endpoint').evaluateAll(nodes=>nodes.map(node=>({symbol:node.dataset.nrStock,time:node.dataset.time})));
   for(const windowName of ['hour','15m']){
    await page.evaluate(windowName=>terminal.render(day.map(s=>({...s,flow:null,analysis:{available:false,window:windowName,reason:'No aligned candles.'}})),{}),windowName);
    await page.waitForSelector('.nr-empty-window');
    const emptyConnectors=await page.locator('.nr-connections path').count();
    await page.evaluate(()=>terminal.render(day,{}));
    await page.waitForSelector('.nr-path',{timeout:3000});
    assert.deepEqual(await page.locator('.nr-endpoint').evaluateAll(nodes=>nodes.map(node=>({symbol:node.dataset.nrStock,time:node.dataset.time}))),initial,'Restored Day must preserve the observed stocks and timestamps');
    assert.equal(emptyConnectors,0,'Empty windows must remove old connectors');assert.equal(await page.locator('.nr-hero').count(),2);assert.equal(await page.locator('.nr-stock').count(),2);
   }
   await page.evaluate(()=>terminal.render(day.map(s=>({...s,flow:null})),{}));await page.waitForSelector('.phloading-axis');
   await page.evaluate(()=>terminal.render(day,{}));await page.waitForSelector('.nr-path',{timeout:3000});
   await page.evaluate(()=>{day[1].sector='IT';terminal.setOptions({emphasis:'sector',sector:'BANK'});});
   await page.waitForSelector('.nr-path.dimmed');assert.equal(await page.locator('.nr-path.dimmed').count(),1);
   await page.evaluate(()=>terminal.setOptions({emphasis:'distribution'}));await page.waitForSelector('.nr-distribution');
   await page.evaluate(()=>terminal.setOptions({emphasis:'selected'}));await page.waitForSelector('.nr-path');
   await page.locator('.nr-path').first().dispatchEvent('pointerover');assert.equal(await page.locator('.nr-path.dimmed').count(),1);await page.keyboard.press('Escape');
   await page.evaluate(()=>terminal.setOptions({emphasis:'selected',focusSymbol:'BETA'}));await page.waitForSelector('.nr-path.bear.highlighted');
   await page.waitForFunction(()=>+getComputedStyle(document.querySelector('.nr-path.highlighted')).opacity>.9&&+getComputedStyle(document.querySelector('.nr-path.dimmed')).opacity<.08);const focusStyle=await page.evaluate(()=>({bright:getComputedStyle(document.querySelector('.nr-path.highlighted')).opacity,muted:getComputedStyle(document.querySelector('.nr-path.dimmed')).opacity,blur:getComputedStyle(document.querySelector('.nr-path.dimmed')).filter}));
   assert.ok(+focusStyle.bright>+focusStyle.muted*10);assert.match(focusStyle.blur,/blur/);
   await page.locator('.nr-path').first().dispatchEvent('pointerout');assert.equal(await page.locator('.nr-path.bear.highlighted').count(),1);
   await page.evaluate(()=>terminal.setOptions({emphasis:'all'}));await page.waitForFunction(()=>!document.querySelector('.nr-path.dimmed'));
   if(viewport.width===390){
    const input=await page.context().newCDPSession(page),send=(type,points)=>input.send('Input.dispatchTouchEvent',{type,touchPoints:points.map((p,i)=>({...p,id:i+1}))});
    await page.locator('.nr-flow').scrollIntoViewIfNeeded();const rect=await page.locator('.nr-flow').boundingBox(),x=rect.x+rect.width*.4,y=rect.y+rect.height*.45;
    await send('touchStart',[{x,y}]);await send('touchMove',[{x:x+30,y:y+1}]);await page.waitForTimeout(50);assert.equal(await page.locator('.nr-scrub-label').isVisible(),true,'Horizontal drag must retain inspection after capture transfers from its SVG child');
    await send('touchEnd',[]);await page.waitForSelector('.nr-popup:not([hidden])',{timeout:2000});await page.locator('[data-nr-close]').click();
    await send('touchStart',[{x,y}]);await send('touchCancel',[]);assert.equal(await page.locator('.nr-scrub-label').isVisible(),false);assert.equal(await page.locator('.nr-popup').isVisible(),false);
    await input.detach();
   }
   await page.evaluate(async()=>{terminal.dispose();const root=document.createElement('div');root.id='market-tools';document.body.append(root);const {mountMarketTools}=await import('/assets/market-tools.js');window.opts={layout:'classic',window:'day',sectorMetric:'change',emphasis:'all',sector:'all',showFlat:false,flatThreshold:.1};window.tools=mountMarketTools({getOptions:()=>opts,getState:()=>({view:'terminal',snapshot:day}),setOptions:async next=>{Object.assign(opts,next);},toast:message=>{throw Error(message);}});});
   await page.addStyleTag({url:'/assets/controls.css'});
   for(const layout of ['classic','responsive']){
    await page.evaluate(layout=>{opts.layout=layout;opts.showFlat=false;tools.update();},layout);
    await page.locator('.display-options summary').click();await page.locator('#show-flat').check();
    await page.waitForFunction(()=>!document.getElementById('flat-threshold-wrap').hidden);
    assert.equal(await page.locator('#display-options-panel').isVisible(),true);
    await page.locator('#flat-threshold').fill('0.25');await page.locator('#flat-threshold').press('Tab');
    await page.waitForFunction(()=>opts.flatThreshold===.25);assert.equal(await page.locator('#display-options-panel').isVisible(),true);
    await page.keyboard.press('Escape');assert.equal(await page.locator('#display-options-panel').isVisible(),false);
    if(layout==='classic'){assert.equal(await page.locator('#flow-emphasis').isDisabled(),true);continue;}
    await page.locator('.display-options summary').click();await page.locator('#flow-emphasis').selectOption('sector');
    await page.waitForFunction(()=>!document.getElementById('focus-sector-wrap').hidden);assert.equal(await page.locator('#display-options-panel').isVisible(),true);
    await page.locator('#focus-sector').selectOption('BANK');await page.waitForFunction(()=>opts.sector==='BANK');assert.equal(await page.locator('#display-options-panel').isVisible(),false);
    await page.locator('.display-options summary').click();await page.locator('#flow-emphasis').selectOption('selected');await page.waitForSelector('#focus-stock');
    assert.equal(await page.locator('#display-options-panel').isVisible(),true);await page.locator('#focus-stock').selectOption('ALPHA');await page.waitForFunction(()=>opts.focusSymbol==='ALPHA');assert.equal(await page.locator('#display-options-panel').isVisible(),false);
    await page.evaluate(()=>{opts.emphasis='all';tools.update();});
   }
   await page.addStyleTag({url:'/assets/style.css'});
   const colors=await page.evaluate(()=>{const star=document.createElement('button');star.className='icon-button starred';star.innerHTML='<svg></svg>';document.body.append(star);const colors={};for(const theme of ['dark','light']){document.documentElement.dataset.theme=theme;colors[theme]={fill:getComputedStyle(star.firstChild).fill,stroke:getComputedStyle(star.firstChild).stroke};}return colors;});
   assert.equal(colors.dark.fill,'rgb(255, 211, 78)');assert.equal(colors.light.fill,'rgb(243, 193, 58)');assert.equal(colors.light.stroke,'rgb(157, 112, 0)');
   assert.deepEqual(errors,[]);console.log(JSON.stringify({viewport,dayHourDay:true,day15mDay:true,loadingRecovery:true,flatAndSectorControls:true,emphasis:true,goldenStars:colors,errors}));await page.close();
  }
  // Legacy canvas conversion must not recolour a theme-aware chart after a
  // keyed live refresh. Assert actual pixels as well as retained chart state.
  const themes=await browser.newContext();await themes.addCookies([{name:'ob_theme',value:'light',domain:'theme.test',path:'/'}]);const preview=await themes.newPage(),themeErrors=[];preview.on('pageerror',error=>themeErrors.push(error.message));
  await preview.route('http://theme.test/**',async route=>{const url=new URL(route.request().url());if(url.pathname==='/'){await route.fulfill({contentType:'text/html',body:'<!doctype html><html data-theme="light"><head><script src="/assets/source-terminal/theme.js"></script><style>body{margin:0}.nr-popup-chart,.ichart{width:500px;height:300px}</style></head><body><main id="preview"></main></body></html>'});return;}await route.fulfill({contentType:url.pathname.endsWith('.css')?'text/css':'text/javascript',body:await fs.readFile(path.join(root,url.pathname))});});
  await preview.goto('http://theme.test/');
  const palettes=await preview.evaluate(async()=>{const {rankStocks}=await import('/assets/engine.js'),{createStockChart}=await import('/assets/tv-chart.js'),{patchMarkup}=await import('/assets/render-utils.js');const start=Date.parse('2026-12-01T09:15:00+05:30'),stock=rankStocks([{symbol:'THEME',name:'Theme fixture',sector:'IT',source:'import',sessionDate:'2026-12-01',previousClose:100,averageDailyMove:2,bars:Array.from({length:30},(_,i)=>({time:start+i*60000,open:100+i*.1,high:100.4+i*.1,low:99.9+i*.1,close:100.2+i*.1,volume:1000}))}])[0],host=document.getElementById('preview'),results=[],tick=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   for(const kind of ['nr-popup-chart','ichart']){const markup=quote=>'<header>'+quote+'</header><div class="'+kind+'" data-render-key="'+(kind==='ichart'?'inspector-chart':'popup-chart')+'"></div>';patchMarkup(host,markup('Initial quote'));const node=host.querySelector('.'+kind),controller=createStockChart(node);controller.update(stock,{timeframe:5,showZones:true});await tick();const canvas=node.querySelector('canvas');node.classList.add('chart-loading');node.setAttribute('aria-busy','true');patchMarkup(host,markup('Live quote'));const loadingRetained=node.classList.contains('chart-loading')&&node.getAttribute('aria-busy')==='true';node.classList.remove('chart-loading');node.removeAttribute('aria-busy');
    for(const theme of ['light','dark','light']){OrderbookTheme.set(theme);controller.update({...stock,price:stock.price+1},{timeframe:5,showZones:true});await tick();results.push({kind,theme,palette:node.dataset.canvasPalette,retained:node===host.querySelector('.'+kind)&&node.querySelector('canvas')===canvas,loadingRetained,rgba:[...canvas.getContext('2d').getImageData(5,5,1,1).data]});}controller.remove();}
   const parent=document.createElement('div');parent.innerHTML='<button id="ordinary" class="button old" data-obsolete="yes">Old</button>';const original=parent.firstChild;patchMarkup(parent,'<button id="ordinary" class="button new">New</button>');return {results,ordinaryUpdated:original===parent.firstChild&&original.className==='button new'&&!original.hasAttribute('data-obsolete')&&original.textContent==='New'};});
  for(const row of palettes.results){assert.equal(row.palette,'native');assert.ok(row.retained&&row.loadingRetained);assert.ok(row.theme==='light'?row.rgba.slice(0,3).every(value=>value>220):row.rgba.slice(0,3).every(value=>value<50),JSON.stringify(row));}assert.ok(palettes.ordinaryUpdated);assert.deepEqual(themeErrors,[]);await themes.close();console.log(JSON.stringify({previewPalettes:palettes.results,ordinaryMarkupUpdates:true,themeErrors}));

  // Exercise the real lazy loader with controlled module/history delivery.
  const page=await browser.newPage();let releaseModule,moduleRequested=false,historyRequests=0,failHistory=true;const moduleGate=new Promise(resolve=>releaseModule=resolve);
  await page.route('http://loader.test/**',async route=>{const url=new URL(route.request().url());
   if(url.pathname==='/'){await route.fulfill({contentType:'text/html',body:'<div id="chart"></div>'});return;}
   if(url.pathname==='/assets/tv-chart.js'){moduleRequested=true;await moduleGate;await route.fulfill({contentType:'text/javascript',body:'export function createStockChart(){window.created=(window.created||0)+1;return {update(){window.painted=true},remove(){window.removed=(window.removed||0)+1},fit(){},flush(){}}}'});return;}
   if(url.pathname==='/api/market/stock'){historyRequests++;await route.fulfill({status:failHistory?503:200,contentType:'application/json',body:JSON.stringify(failHistory?{error:'Fixture history unavailable'}:{stock:{symbol:'TEST',chartKey:'loader-case',bars:[],historyState:'full'}})});return;}
   await route.fulfill({contentType:'text/javascript',body:await fs.readFile(path.join(root,url.pathname))});
  });
  await page.goto('http://loader.test/');await page.evaluate(async()=>{const {createStockChart}=await import('/assets/chart-loader.js');window.handle=createStockChart(document.getElementById('chart'));handle.update({symbol:'TEST',chartKey:'loader-case',boardToken:'fixture',historyState:'summary'},{timeframe:15});});
  await page.waitForSelector('.chart-load-error');assert.equal(moduleRequested,true);assert.equal(historyRequests,1,'History must start before the module finishes');releaseModule();await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));assert.equal(await page.evaluate(()=>window.created||0),0,'Late modules must not create orphaned charts after history failure');
  failHistory=false;await page.locator('.chart-load-error button').click();await page.waitForFunction(()=>window.painted);assert.equal(await page.evaluate(()=>window.created),1);await page.evaluate(()=>handle.remove());assert.equal(await page.evaluate(()=>window.removed),1);await page.close();console.log(JSON.stringify({parallelHistoryAndModule:true,noLateOrphan:true,retryOwnership:true}));
 }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
