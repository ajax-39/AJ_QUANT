// A provider poll is not a chart update unless market values or reporting metadata changed.
export function marketContentKey(stock){
 return JSON.stringify([stock.symbol,stock.name,stock.sector,stock.sessionDate,stock.previousClose,stock.averageDailyMove,stock.baselineSessions,stock.dailyScaleFactor,stock.eventRisk,stock.qualityWarnings,stock.bars.map(b=>[b.time,b.open,b.high,b.low,b.close,b.volume])]);
}
