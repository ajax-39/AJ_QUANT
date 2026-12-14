const zoneKey=zone=>zone?[zone.direction,zone.originTime??zone.time,zone.confirmedTime??zone.formedTime,zone.low,zone.high].join('|'):null;
export function summarizeMarketRow(stock){return {symbol:stock.symbol,sessionDate:stock.sessionDate,price:stock.price,rank:stock.rank||null,direction:stock.direction,lastCandleAt:stock.lastCandleAt??stock.bars?.at(-1)?.time,zone:stock.zone?{key:zoneKey(stock.zone),low:stock.zone.low,high:stock.zone.high,direction:stock.zone.direction}:null,zones:(stock.zones||[]).map(z=>({key:zoneKey(z),active:z.active,invalidatedTime:z.invalidatedTime??null})),refreshError:stock.refreshError??null};}
export function marketChanges(previous,rows,{observedAt=Date.now()}={}){
 const before=new Map((previous||[]).map(row=>[row.symbol,row])),events=[];
 for(const stock of rows){const row=summarizeMarketRow(stock),old=before.get(row.symbol);if(!old||old.sessionDate!==row.sessionDate||row.lastCandleAt<old.lastCandleAt)continue;
  const add=(type,title,detail,key='')=>events.push({id:[row.sessionDate,row.symbol,type,row.lastCandleAt,key].join(':'),symbol:row.symbol,sessionDate:row.sessionDate,type,title,detail,asOf:row.lastCandleAt,observedAt});
  if(row.zone&&row.zone.key!==old.zone?.key)add('zone-confirmed','New structural zone',row.zone.direction+' zone '+row.zone.low+'–'+row.zone.high,row.zone.key);
  for(const zone of row.zones)if(!zone.active&&old.zones?.some(z=>z.key===zone.key&&z.active))add('zone-invalidated','Zone invalidated','A completed candle closed beyond the structural zone.',zone.key);
  if(row.rank&&row.rank<=10&&(!old.rank||old.rank>10||old.direction!==row.direction))add('top-ten','Entered top 10',row.direction+' rank #'+row.rank);
  if(row.rank&&old.rank&&row.direction===old.direction&&Math.abs(old.rank-row.rank)>=3)add('rank-change',row.rank<old.rank?'Rank improved':'Rank slipped','#'+old.rank+' → #'+row.rank);
 }
 return events;
}
export function alertCondition(rule,stock){
 if(!stock)return null;
 if(rule.type==='price-above')return stock.price>=rule.value;
 if(rule.type==='price-below')return stock.price<=rule.value;
 if(rule.type==='rank-above')return stock.rank>0&&stock.rank<=rule.value;
 if(rule.type==='zone-entry')return !!stock.zone&&stock.price>=stock.zone.low&&stock.price<=stock.zone.high;
 if(rule.type==='zone-invalidated')return false;
 return null;
}
export function alertTransition(rule,stock,previous){
 const row=summarizeMarketRow(stock),condition=alertCondition(rule,stock),baseline={sessionDate:row.sessionDate,condition,lastCandleAt:row.lastCandleAt,zoneKey:row.zone?.key||null,zoneKeys:row.zones.filter(z=>z.active).map(z=>z.key)};
 if(!previous||previous.sessionDate!==row.sessionDate||row.lastCandleAt<previous.lastCandleAt)return {next:baseline,fire:false};
 const invalidated=rule.type==='zone-invalidated'&&row.zones.some(z=>!z.active&&previous.zoneKeys?.includes(z.key));
 return {next:baseline,fire:invalidated||(condition===true&&previous.condition===false)};
}
