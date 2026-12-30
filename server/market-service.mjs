import {marketFetchPlan} from './fetch-policy.mjs';
import {scanCoverage} from './coverage.mjs';
import {scanSessionCandleGaps,mergeCandleBars} from './candle-gaps.mjs';
import {HistoricalStore} from './historical-store.mjs';
import {SessionStore} from './session-store.mjs';
import {YahooProvider,validateProviderStock,providerDiagnostics} from './provider-contract.mjs';
import {marketSession,minuteOfDay,PREOPEN_REFRESH_MINUTE,sessionTimestamp} from '../public/assets/exchange-calendar.js';
import {marketContentKey} from './market-content.mjs';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import path from 'node:path';
import {FnoUniverse} from './fno-universe.mjs';
import {fetchYahooChart,normalizeYahooStock} from './yahoo.mjs';

export class MarketService{
  constructor({cacheDir,universe,universeService,chartFetcher=fetchYahooChart,provider,liveFeed=null,recording=false,now=Date.now,paceMs=180}={}){this.fetchState={};this.scanTotal=0;this.cacheDir=cacheDir;this.recording=recording;this.universeService=universe===undefined?(universeService||new FnoUniverse({cacheDir,now})):null;this.universe=universe??this.universeService.manifest.stocks;this.provider=provider||new YahooProvider({fetchChart:chartFetcher,normalize:normalizeYahooStock});this.liveFeed=liveFeed;this.providerId=this.provider.descriptor?.id;if(!/^[a-z][a-z0-9-]{0,31}$/.test(this.providerId||'')||typeof this.provider.stock!=='function')throw Error('A provider requires a stable id, descriptor and canonical stock() method');this.cacheFile=this.providerId+'-market.json';const providerCache=cacheDir?(this.providerId==='yahoo'?cacheDir:path.join(cacheDir,'providers',this.providerId)):null;this.historical=providerCache?new HistoricalStore(path.join(providerCache,'historical')):null;this.now=now;this.paceMs=paceMs;this.stocks=new Map();this.contentKeys=new Map();this.daily=new Map();this.failures=new Map();this.revision=0;this.active=false;this.completed=0;this.startedAt=null;this.nextScheduledAt=0;this.finishedAt=null;this.cooldownUntil=0;this._livePersistTimer=null;this._delayedHealCooldown=new Map();this.recorder=providerCache&&recording?new SessionStore(path.join(providerCache,'sessions')):null;this.ready=this.load().then(async()=>{if(this.recorder||this.onSnapshot)try{await this.persistSnapshot();}catch(error){if(this.recorder)this.recorder.error=error.message;this.featureErrors={...this.featureErrors,snapshot:error.message};}});}
  async load(){
    if(this.universeService){await this.universeService.ready;this.universe=this.universeService.manifest.stocks;}
    if(!this.cacheDir)return;
    try{const data=JSON.parse(await readFile(path.join(this.cacheDir,this.cacheFile),'utf8'));if(data.version!==1||data.provider&&data.provider!==this.providerId)return;if(data.fetchState&&typeof data.fetchState.date==='string'&&Number.isSafeInteger(data.fetchState.attempts)&&data.fetchState.attempts>=0&&data.fetchState.attempts<=3&&Number.isFinite(data.fetchState.lastAttemptAt))this.fetchState=data.fetchState;if(typeof data.fetchState?.rolloverDate==='string')this.fetchState={...this.fetchState,rolloverDate:data.fetchState.rolloverDate};const allowed=new Set(this.universe.map(s=>s[0]));for(const s of data.stocks||[])if(allowed.has(s.symbol)&&s.source===this.providerId&&(this.providerId==='yahoo'?[2,3].includes(s.normalizationVersion):s.adapterVersion===(this.provider.cacheVersion||1))&&Array.isArray(s.bars)&&s.bars.length>0&&s.bars.every(b=>Number.isFinite(b.time)&&Number.isFinite(b.close))){const definition=this.universe.find(d=>d[0]===s.symbol);this.stocks.set(s.symbol,{...s,name:definition[1],sector:definition[2],eventRisk:null});}for(const [symbol,item] of data.daily||[])if(allowed.has(symbol)&&(this.providerId==='yahoo'?item?.chart:item!=null))this.daily.set(symbol,item);for(const stock of this.stocks.values())this.contentKeys.set(stock.symbol,marketContentKey(stock));if(this.stocks.size)this.revision++;}catch(error){if(error.code!=='ENOENT')this.cacheWarning='The previous provider cache could not be read; new data will be requested.';}
  }
  async persistSnapshot(){const snapshot=this.snapshot();if(this.onSnapshot)return this.onSnapshot(snapshot);return this.recorder?.record(snapshot);}
  snapshot(){
    const all=[...this.stocks.values()];const sessionDate=all.map(s=>s.sessionDate).sort().at(-1)||null;
    const stocks=all.filter(s=>s.sessionDate===sessionDate).map(s=>({...s,refreshError:this.failures.get(s.symbol)||null}));
    return {source:this.providerId,revision:this.revision,sessionDate,stocks,status:this.status()};
  }
  overview(){
    const data=this.snapshot();return {...data,kind:'overview',stocks:data.stocks.map(s=>({symbol:s.symbol,name:s.name,sector:s.sector,previousClose:s.previousClose,averageDailyMove:s.averageDailyMove,sessionDate:s.sessionDate,source:s.source,bars:s.bars.length>1?[s.bars[0],s.bars.at(-1)]:s.bars}))};
  }
  status(){
    const now=this.now(),session=marketSession(now);
    const latest=[...this.stocks.values()].map(s=>s.sessionDate).sort().at(-1)||null;
    const availableSymbols=new Set([...this.stocks.values()].filter(s=>s.sessionDate===latest).map(s=>s.symbol));const available=availableSymbols.size;
    const openAt=session.trading?sessionTimestamp(session.date,session.open):null;
    const missingOpen=openAt&&latest===session.date?[...this.stocks.values()].filter(s=>s.sessionDate===latest&&s.bars?.[0]?.time>openAt).length:0;
    const latestStocks=[...this.stocks.values()].filter(s=>s.sessionDate===latest);
    const candleGaps=scanSessionCandleGaps(latestStocks,session,now);
    const status={featureErrors:this.featureErrors||{},serverTime:now,timeZone:'Asia/Kolkata',recording:{enabled:!!this.recorder,error:this.recorder?.error||null},provider:providerDiagnostics(this.provider,{requested:this.universe.length,available,failures:[...this.failures].map(([symbol,message])=>({symbol,message}))}),liveFeed:this.liveFeed?this.liveFeed.status():null,liveSeeded:latestStocks.filter(s=>s.liveSeeded).length,missingOpen,candleGaps,oldestFetchedAt:available?Math.min(Infinity,...latestStocks.map(s=>s.fetchedAt||0)):0,source:this.providerId,latestFetchedAt:Math.max(0,...[...this.stocks.values()].map(s=>s.fetchedAt||0)),universe:this.universeService?.status()||{source:'Configured test universe',total:this.universe.length},coverage:scanCoverage(this.universe,availableSymbols),revision:this.revision,refreshing:this.active,completed:this.completed,total:this.active?this.scanTotal:this.universe.length,available,failed:this.failures.size,failures:[...this.failures].map(([symbol,message])=>({symbol,message})),startedAt:this.startedAt,finishedAt:this.finishedAt,nextRefreshAt:Math.max(this.nextScheduledAt,this.cooldownUntil),cooldownUntil:this.cooldownUntil,session,marketHours:session.marketHours,freshness:this.freshness(latest),sessionDate:latest,cacheWarning:this.cacheWarning||null};return {...status,fetchPolicy:marketFetchPlan(status,now,this.fetchState)};
  }
  freshness(date){
    const stocks=[...this.stocks.values()].filter(s=>s.sessionDate===date),times=stocks.map(s=>s.bars?.at(-1)?.time).filter(Number.isFinite),latest=times.length?Math.max(...times):null,oldest=times.length?Math.min(...times):null;
    return {latestCandleAt:latest,oldestCandleAt:oldest,fresh:times.filter(t=>this.now()-t<=120000).length,loaded:times.length,lagSeconds:latest?Math.max(0,Math.floor((this.now()-latest)/1000)):null,synchronized:times.length>0&&latest-oldest<=60000,targetSeconds:60};
  }
  _saveCache(){
    if(!this.cacheDir)return Promise.resolve();
    this._saveQueue=(this._saveQueue||Promise.resolve()).then(async()=>{
      try{await mkdir(this.cacheDir,{recursive:true});const file=path.join(this.cacheDir,this.cacheFile);await writeFile(file+'.tmp',JSON.stringify({version:1,provider:this.providerId,fetchState:this.fetchState,stocks:[...this.stocks.values()],daily:[...this.daily]}));await rename(file+'.tmp',file);}catch{this.cacheWarning='Data loaded, but the on-disk cache could not be saved.';}
    });
    return this._saveQueue;
  }
  async rolloverIfDue(){
    await this.ready;
    const now=this.now(),session=marketSession(now);
    if(!session.trading||minuteOfDay(now)<PREOPEN_REFRESH_MINUTE)return false;
    const today=session.date;
    if(this.fetchState.rolloverDate===today)return false;
    const latest=[...this.stocks.values()].map(s=>s.sessionDate).sort().at(-1)||null;
    this.fetchState={...this.fetchState,rolloverDate:today};
    if(latest===today){await this._saveCache();return false;}
    if(!this.stocks.size&&!this.failures.size){await this._saveCache();return false;}
    this.stocks.clear();this.contentKeys.clear();this.failures.clear();
    this.revision++;
    await this._saveCache();
    if(this.recorder||this.onSnapshot)try{await this.persistSnapshot();}catch{}
    return true;
  }
  async ensureFresh(){
    await this.ready;const status=this.status(),policy=status.fetchPolicy,now=this.now();const delayedSet=new Set();if(status.marketHours&&status.sessionDate===policy.targetDate&&status.available>0){const expectedMin=Math.floor(now/60000)*60000;for(const [symbol] of this.universe){const cached=this.stocks.get(symbol);const lastTime=cached?.bars?.at(-1)?.time||0;const lastHeal=this._delayedHealCooldown.get(symbol)||0;if(cached&&cached.sessionDate===policy.targetDate&&lastTime>0&&expectedMin-lastTime>=120000&&now-lastHeal>=45000){delayedSet.add(symbol);this._delayedHealCooldown.set(symbol,now);}}}if(!policy.shouldFetch){if(delayedSet.size>0)return this.refresh({symbols:delayedSet});return;}let symbols=null;const gapSet=new Set(status.candleGaps?.symbols||[]);if(policy.mode==='closing'){symbols=new Set(this.universe.filter(([symbol])=>{const cached=this.stocks.get(symbol);return !cached||cached.sessionDate!==policy.targetDate||cached.fetchedAt<policy.closeReadyAt||this.failures.has(symbol)||gapSet.has(symbol);}).map(([symbol])=>symbol));this.fetchState={...this.fetchState,date:policy.targetDate,attempts:(this.fetchState.date===policy.targetDate?this.fetchState.attempts:0)+1,lastAttemptAt:this.now()};}else if(policy.mode==='market'&&status.liveFeed?.connected&&status.sessionDate===policy.targetDate&&status.available>0&&(!status.coverage?.complete||status.liveSeeded>0||status.missingOpen>0||gapSet.size>0||delayedSet.size>0)){const openAt=sessionTimestamp(policy.targetDate,status.session?.open??555);symbols=new Set(this.universe.filter(([symbol])=>{const cached=this.stocks.get(symbol);return !cached||cached.sessionDate!==policy.targetDate||cached.liveSeeded||cached.bars?.[0]?.time>openAt||gapSet.has(symbol)||delayedSet.has(symbol);}).map(([symbol])=>symbol));if(status.missingOpen>0){this.fetchState={...this.fetchState,openRetryDate:policy.targetDate,openRetryAttempts:(this.fetchState.openRetryDate===policy.targetDate?this.fetchState.openRetryAttempts||0:0)+1,openRetryAt:this.now()};}this.fetchState={...this.fetchState,gapRetryDate:policy.targetDate,gapRetryAttempts:(this.fetchState.gapRetryDate===policy.targetDate?this.fetchState.gapRetryAttempts||0:0)+(gapSet.size>0?1:0),gapRetryAt:this.now()};}else if(policy.mode==='market'&&delayedSet.size>0){symbols=delayedSet;}return this.refresh({symbols});
  }
  refresh({symbols=null}={}){
    const isTargetedHeal=Boolean(symbols&&symbols.size>0);
    if(this.active||this.now()<this.cooldownUntil||(!isTargetedHeal&&this.startedAt&&this.now()<this.nextScheduledAt))return this.job||Promise.resolve();
    this.active=true;this.scanTotal=symbols?.size??this.universe.length;this.completed=0;this.startedAt=this.now();this.nextScheduledAt=Math.floor(this.startedAt/60000)*60000+63000;this.failures.clear();
    this.job=this.run(symbols).finally(async()=>{this.active=false;this.finishedAt=this.now();if(this.recorder||this.onSnapshot)try{await this.persistSnapshot();}catch(error){if(this.recorder)this.recorder.error=error.message;this.featureErrors={...this.featureErrors,snapshot:error.message};}});return this.job;
  }
  async run(symbols=null){
    const historyGroups=new Map();
    await this.ready;const oldMembers=this.universe.map(d=>d.join('|')).join(';');if(this.universeService){await this.universeService.refresh();this.universe=this.universeService.manifest.stocks;const allowed=new Map(this.universe.map(d=>[d[0],d]));for(const [symbol,stock]of this.stocks){if(!allowed.has(symbol)){this.stocks.delete(symbol);this.contentKeys.delete(symbol);this.daily.delete(symbol);}else{const d=allowed.get(symbol);this.stocks.set(symbol,{...stock,name:d[1],sector:d[2]});}}}if(oldMembers!==this.universe.map(d=>d.join('|')).join(';'))this.revision++;let cursor=0;
    const prioritized=this.universe.filter(([symbol])=>!symbols||symbols.has(symbol)||!this.stocks.has(symbol)).sort((a,b)=>{const first=['SBIN','IREDA','RELIANCE','HDFCBANK','INFY','TCS','AXISBANK','FORTIS','TITAN','PAYTM'];const ai=first.indexOf(a[0]),bi=first.indexOf(b[0]);return(ai<0?999:ai)-(bi<0?999:bi);});
    const stepPaceMs=this.providerId==='upstox'?Math.max(this.paceMs,260):this.paceMs;
    this.scanTotal=prioritized.length;const worker=async()=>{while(cursor<prioritized.length&&this.now()>=this.cooldownUntil){const definition=prioritized[cursor++],symbol=definition[0],cached=this.stocks.get(symbol);try{
      if(!symbols&&cached&&!cached.liveSeeded&&(cached.adapterVersion??cached.normalizationVersion)===(this.provider.cacheVersion||1)&&this.now()-cached.fetchedAt<50000){this.completed++;continue;}
      const result=await this.provider.stock(definition,{daily:this.daily.get(symbol),cached,now:this.now()});
      for(const historic of result.history||[]){validateProviderStock(historic,definition);if(!historyGroups.has(historic.sessionDate))historyGroups.set(historic.sessionDate,[]);historyGroups.get(historic.sessionDate).push(historic);}
      if(result.daily)this.daily.set(symbol,result.daily);if(result.warning)this.failures.set(symbol,result.warning);
      const mergedBars=cached&&cached.sessionDate===result.stock.sessionDate?mergeCandleBars(cached.bars,result.stock.bars):result.stock.bars;
      const mergedResult={...result.stock,bars:mergedBars,lastCandleAt:mergedBars.at(-1)?.time??result.stock.lastCandleAt};
      const stock={...validateProviderStock(mergedResult,definition),source:this.providerId,adapterVersion:this.provider.cacheVersion||1,name:definition[1],sector:definition[2],fetchedAt:this.now()};this.stocks.set(symbol,stock);const contentKey=marketContentKey(stock);if(this.contentKeys.get(symbol)!==contentKey){this.contentKeys.set(symbol,contentKey);this.revision++;}
    }catch(error){this.failures.set(symbol,error.message||'Provider data unavailable');if(error.status===429)this.cooldownUntil=this.now()+(this.providerId==='upstox'?45000:120000);}
      this.completed++;if(this.completed%25===0)this._saveCache();if(stepPaceMs)await new Promise(resolve=>setTimeout(resolve,stepPaceMs));
    }};
    await Promise.all(this.providerId==='upstox'?[worker()]:[worker(),worker()]);
    if(this.historical&&historyGroups.size)try{await this.historical.save(historyGroups,this.universe);}catch{this.cacheWarning='Historical candles could not be saved. The current board remains available.';}
    if(this.cooldownUntil>this.now())for(const definition of prioritized.slice(cursor))this.failures.set(definition[0],'Not requested: provider rate-limit cooldown.');
    await this._saveCache();
  }
  async setProvider(provider,{liveFeed=null}={}){
    if(!provider?.descriptor?.id||typeof provider.stock!=='function')throw Error('Invalid provider');
    this.liveFeed?.stop();
    if(this._livePersistTimer){clearTimeout(this._livePersistTimer);this._livePersistTimer=null;}
    this.provider=provider;this.providerId=provider.descriptor.id;this.liveFeed=liveFeed;
    this.cacheFile=this.providerId+'-market.json';
    const providerCache=this.cacheDir?(this.providerId==='yahoo'?this.cacheDir:path.join(this.cacheDir,'providers',this.providerId)):null;
    this.historical=providerCache?new HistoricalStore(path.join(providerCache,'historical')):null;
    this.recorder=providerCache&&this.recording?new SessionStore(path.join(providerCache,'sessions')):null;
    this.stocks.clear();this.contentKeys.clear();this.daily.clear();this.failures.clear();
    this.fetchState={};this.active=false;this.completed=0;this.startedAt=null;this.nextScheduledAt=0;this.finishedAt=null;this.cooldownUntil=0;this.cacheWarning=null;
    await this.load();
    this.revision++;
    if(this.recorder||this.onSnapshot)try{await this.persistSnapshot();}catch{}
    return this.status();
  }
  applyLiveUpdates(updates){
    let changed=false;
    const bySymbol=new Map(this.universe.map(d=>[d[0],d]));
    for(const u of updates||[]){
      if(!u||u.isIndex||!u.bar||!u.symbol)continue;
      const cached=this.stocks.get(u.symbol);
      if(!cached||!Array.isArray(cached.bars)||!cached.bars.length){
        const definition=bySymbol.get(u.symbol);
        if(!definition)continue;
        const dailyItem=this.daily.get(u.symbol);
        const previousClose=u.prevClose||dailyItem?.previousClose||dailyItem?.close||u.bar.open;
        const seeded={
          symbol:u.symbol,
          name:definition[1],
          sector:definition[2],
          source:this.providerId,
          adapterVersion:this.provider.cacheVersion||1,
          sessionDate:u.bar.sessionDate,
          previousClose,
          bars:[{time:u.bar.time,open:u.bar.open,high:u.bar.high,low:u.bar.low,close:u.bar.close,volume:u.bar.volume}],
          providerTimestamp:u.receivedAt||this.now(),
          fetchedAt:u.receivedAt||this.now(),
          liveSeeded:true,
        };
        this.stocks.set(u.symbol,seeded);
        this.contentKeys.set(u.symbol,marketContentKey(seeded));
        changed=true;
        continue;
      }
      if(u.bar.sessionDate<cached.sessionDate)continue;
      let bars,previousClose=cached.previousClose,sessionDate=cached.sessionDate,liveSeeded=!!cached.liveSeeded;
      if(u.bar.sessionDate>cached.sessionDate){
        sessionDate=u.bar.sessionDate;
        previousClose=u.prevClose||cached.bars.at(-1).close||cached.previousClose;
        bars=[{time:u.bar.time,open:u.bar.open,high:u.bar.high,low:u.bar.low,close:u.bar.close,volume:u.bar.volume}];
        liveSeeded=true;
      }else{
        bars=cached.bars.slice();
        const last=bars.at(-1);
        if(last&&last.time===u.bar.time){
          bars[bars.length-1]={time:u.bar.time,open:last.open,high:Math.max(last.high,u.bar.high),low:Math.min(last.low,u.bar.low),close:u.bar.close,volume:Math.max(last.volume||0,u.bar.volume||0)};
        }else if(!last||u.bar.time>last.time){
          bars.push({time:u.bar.time,open:u.bar.open,high:u.bar.high,low:u.bar.low,close:u.bar.close,volume:u.bar.volume});
        }else{continue;}
      }
      const updated={...cached,sessionDate,previousClose,bars,providerTimestamp:u.receivedAt||this.now(),fetchedAt:u.receivedAt||this.now(),...(liveSeeded?{liveSeeded:true}:{})};
      if(!liveSeeded)delete updated.liveSeeded;
      this.stocks.set(u.symbol,updated);
      this.contentKeys.set(u.symbol,marketContentKey(updated));
      changed=true;
    }
    if(changed){
      this.revision++;
      if(!this._livePersistTimer&&(this.recorder||this.onSnapshot)){
        this._livePersistTimer=setTimeout(()=>{this._livePersistTimer=null;this.persistSnapshot().catch(()=>{});},1000);
        this._livePersistTimer.unref?.();
      }
    }
    return changed;
  }
}
