import {alertTransition} from '../public/assets/market-events.js';
import {readExperience} from '../public/assets/experience-state.js';
import {stockFreshness} from '../public/assets/stock-freshness.js';
import {minuteOfDay} from '../public/assets/exchange-calendar.js';
import {createHash} from 'node:crypto';

export function initializeAlerts(accounts){accounts.db.exec("CREATE TABLE IF NOT EXISTS alert_state(user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,rule_id TEXT NOT NULL,state TEXT NOT NULL,PRIMARY KEY(user_id,rule_id));CREATE TABLE IF NOT EXISTS alert_events(id TEXT PRIMARY KEY,user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,rule_id TEXT NOT NULL,symbol TEXT NOT NULL,type TEXT NOT NULL,provider_id TEXT NOT NULL DEFAULT 'unknown',message TEXT NOT NULL,as_of INTEGER NOT NULL,created_at INTEGER NOT NULL,quiet INTEGER NOT NULL);CREATE INDEX IF NOT EXISTS user_alert_time ON alert_events(user_id,created_at);");if(!accounts.all('PRAGMA table_info(alert_events)').some(column=>column.name==='provider_id'))accounts.db.exec("ALTER TABLE alert_events ADD COLUMN provider_id TEXT NOT NULL DEFAULT 'unknown'");}
export function quietTime(preferences,now){const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3)),start=minutes(preferences.quietStart),end=minutes(preferences.quietEnd),minute=minuteOfDay(now);return start===end?false:start<end?minute>=start&&minute<end:minute>=start||minute<end;}
export function evaluateUserAlerts(accounts,rows,status){
 if(!status?.marketHours||!rows.length)return;
 const stocks=new Map(rows.map(stock=>[stock.symbol,stock])),now=accounts.now();
 accounts.atomic(()=>{
  for(const workspace of accounts.all("SELECT workspaces.user_id,users.role,json_extract(workspaces.data,'$.ux.alertRules') AS rules,json_extract(workspaces.data,'$.ux.alertPreferences') AS preferences FROM workspaces JOIN users ON users.id=workspaces.user_id WHERE users.status='active' AND json_array_length(json_extract(workspaces.data,'$.ux.alertRules'))>0")){
   const source=rows[0]?.source||'unknown';if(source==='kotak-neo'&&!accounts.providerAccess({id:workspace.user_id,role:workspace.role}).allowed){accounts.sql('DELETE FROM alert_state WHERE user_id=?',workspace.user_id);continue;}
   const ux=readExperience({alertRules:JSON.parse(workspace.rules||'[]'),alertPreferences:JSON.parse(workspace.preferences||'{"desktop":false,"quietStart":"22:00","quietEnd":"08:00"}')}),rules=new Set(ux.alertRules.map(rule=>rule.id));
   for(const old of accounts.all('SELECT rule_id FROM alert_state WHERE user_id=?',workspace.user_id))if(!rules.has(old.rule_id))accounts.sql('DELETE FROM alert_state WHERE user_id=? AND rule_id=?',workspace.user_id,old.rule_id);
   for(const rule of ux.alertRules){if(!rule.enabled){accounts.sql('DELETE FROM alert_state WHERE user_id=? AND rule_id=?',workspace.user_id,rule.id);continue;}
    const stock=stocks.get(rule.symbol);if(!stock||stock.analysis?.available===false||stockFreshness(stock,status,now).state==='delayed')continue;
    const record=accounts.one('SELECT state FROM alert_state WHERE user_id=? AND rule_id=?',workspace.user_id,rule.id),saved=record?JSON.parse(record.state):null;
    const fingerprint=JSON.stringify([source,rule.symbol,rule.type,rule.value]),previous=saved?.fingerprint===fingerprint?saved:null,transition=alertTransition(rule,stock,previous);
    accounts.sql('INSERT INTO alert_state(user_id,rule_id,state) VALUES(?,?,?) ON CONFLICT(user_id,rule_id) DO UPDATE SET state=excluded.state',workspace.user_id,rule.id,JSON.stringify({...transition.next,fingerprint}));
    if(!transition.fire)continue;
    const message=rule.type==='zone-entry'?'Price entered the active structural zone':rule.type==='zone-invalidated'?'A completed candle invalidated a structural zone':rule.type==='rank-above'?'Day rank reached #'+stock.rank:rule.type==='price-above'?'Price crossed above '+rule.value:'Price crossed below '+rule.value;
    const key=createHash('sha256').update(JSON.stringify([workspace.user_id,rule.id,fingerprint,stock.sessionDate,stock.lastCandleAt??stock.bars.at(-1).time,message])).digest('hex');
    accounts.sql('INSERT OR IGNORE INTO alert_events(id,user_id,rule_id,symbol,type,provider_id,message,as_of,created_at,quiet) VALUES(?,?,?,?,?,?,?,?,?,?)',key,workspace.user_id,rule.id,rule.symbol,rule.type,source,message,stock.lastCandleAt??stock.bars.at(-1).time,now,quietTime(ux.alertPreferences,now)?1:0);
   }
   accounts.sql('DELETE FROM alert_events WHERE user_id=? AND id NOT IN (SELECT id FROM alert_events WHERE user_id=? ORDER BY created_at DESC LIMIT 500)',workspace.user_id,workspace.user_id);
  }
 });
}
export function userAlertHistory(accounts,userId,after=0){return {items:accounts.all('SELECT id,rule_id AS ruleId,symbol,type,message,as_of AS asOf,created_at AS createdAt,quiet,provider_id AS providerId FROM alert_events WHERE user_id=? AND created_at>? AND (provider_id!=? OR ?=1) ORDER BY created_at DESC LIMIT 200',userId,after,'kotak-neo',accounts.providerAccess(accounts.user(userId)).allowed?1:0),capabilities:{backgroundEvaluation:true,browserNotifications:'Only while an authenticated page is open and permission is granted; no push delivery.',baseline:'Rules arm on the next fresh scan. Alerts fire on subsequent condition changes, not retroactively.'}};}
