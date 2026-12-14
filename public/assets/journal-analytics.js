import {tradePnL} from './engine.js';
export function netTradePnL(trade){const gross=tradePnL(trade);return gross==null?null:gross-Number(trade.fees||0);}
export function normalizeJournalTrade(row){
 const t={id:typeof row.id==='string'&&row.id?row.id:crypto.randomUUID(),symbol:String(row.symbol||'').trim().toUpperCase(),side:row.side||'long',from:row.from||row.date,to:row.to||'',entry:Number(row.entry),exit:row.exit==null||row.exit===''?null:Number(row.exit),quantity:Number(row.quantity),fees:Number(row.fees||0),setup:String(row.setup||'Other'),notes:String(row.notes||'')};
 const date=d=>/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().slice(0,10)===d;
 if(!/^[A-Z0-9&._-]{1,30}$/.test(t.symbol)||!['long','short'].includes(t.side)||!date(t.from)||t.to&&!date(t.to)||t.to&&t.to<t.from||![t.entry,t.quantity,t.fees].every(Number.isFinite)||t.entry<=0||!Number.isInteger(t.quantity)||t.quantity<=0||t.fees<0||t.exit!=null&&(!Number.isFinite(t.exit)||t.exit<=0||!t.to)||t.to&&t.exit==null)throw Error('Invalid trade row for '+(t.symbol||'unnamed stock'));
 return t;
}
export function journalStats(trades){
 const closed=trades.filter(t=>netTradePnL(t)!=null).sort((a,b)=>(a.to||a.from).localeCompare(b.to||b.from));
 const values=closed.map(netTradePnL),wins=values.filter(v=>v>0),losses=values.filter(v=>v<0),profit=wins.reduce((a,b)=>a+b,0),loss=-losses.reduce((a,b)=>a+b,0);
 let equity=0,peak=0,maxDrawdown=0,streak=0,maxWinRun=0,maxLossRun=0;const days=new Map();
 closed.forEach((t,i)=>{const v=values[i];equity+=v;peak=Math.max(peak,equity);maxDrawdown=Math.min(maxDrawdown,equity-peak);streak=v>0?(streak>0?streak+1:1):v<0?(streak<0?streak-1:-1):0;maxWinRun=Math.max(maxWinRun,streak);maxLossRun=Math.max(maxLossRun,-streak);const day=t.to||t.from,d=days.get(day)||{date:day,pnl:0,count:0};d.pnl+=v;d.count++;days.set(day,d);});
 equity=0;peak=0;const curve=[...days.values()].map(d=>{equity+=d.pnl;peak=Math.max(peak,equity);return {...d,equity,drawdown:equity-peak};});
 const byDay=[...days.values()].sort((a,b)=>b.pnl-a.pnl),bySetup=new Map();closed.forEach(t=>{const name=t.setup||'Other',v=bySetup.get(name)||{name,count:0,pnl:0};v.count++;v.pnl+=netTradePnL(t);bySetup.set(name,v);});
 maxDrawdown=Math.min(0,...curve.map(d=>d.drawdown));
 return {total:trades.length,closed:closed.length,open:trades.length-closed.length,net:values.reduce((a,b)=>a+b,0),fees:trades.reduce((a,b)=>a+Number(b.fees||0),0),wins:wins.length,losses:losses.length,winRate:closed.length?wins.length/closed.length*100:0,profitFactor:loss?profit/loss:profit?Infinity:null,expectancy:closed.length?values.reduce((a,b)=>a+b,0)/closed.length:0,avgWin:wins.length?profit/wins.length:0,avgLoss:losses.length?loss/losses.length:0,maxDrawdown,streak,maxWinRun,maxLossRun,curve,days:[...days.values()],best:byDay[0]||null,worst:byDay.at(-1)||null,setups:[...bySetup.values()].sort((a,b)=>b.pnl-a.pnl),long:closed.filter(t=>t.side!=='short').reduce((a,b)=>a+netTradePnL(b),0),short:closed.filter(t=>t.side==='short').reduce((a,b)=>a+netTradePnL(b),0)};
}
