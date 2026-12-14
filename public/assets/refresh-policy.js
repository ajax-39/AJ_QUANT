import {latestTradingSession} from './exchange-calendar.js';
// A complete closing session is useful immediately; do not rescan it on every visit.
export function refreshOnConnect(status,now=Date.now()){
 if(status?.fetchPolicy)return status.fetchPolicy.shouldFetch;
 if(!status||status.marketHours||!status.available||!status.coverage?.complete||status.failed||status.session?.verified===false)return true;
 const session=latestTradingSession(now),date=session.date;
 if(status.sessionDate!==date)return true;
 const close=session.closeAt;
 return !(status.latestFetchedAt>=close||(status.freshness?.latestCandleAt??0)+60000>=close);
}
export function marketPollDelay(status,now=Date.now(),hidden=false){
 if(hidden)return 60000;if(status?.liveFeed?.connected&&status?.marketHours)return 1000;if(status?.refreshing)return 2500;if(status?.marketHours)return 5000;
 return Math.max(5000,Math.min(60000,(status?.fetchPolicy?.nextCheckAt??now+60000)-now));
}
