import {normalizeScannerOptions} from './scanner-options.js';

const symbolPattern=/^[A-Z0-9&._-]{1,35}$/;
const datePattern=/^\d{4}-\d{2}-\d{2}$/;
const clockPattern=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
export const alertTypes=['zone-entry','zone-invalidated','rank-above','price-above','price-below'];
export function defaultExperience(){return {views:[],alertRules:[],annotations:[],compareSymbols:[],recents:[],tipsDismissed:[],onboardingComplete:false,seenAlertAt:0,seenChangeAt:0,freezeEnabled:true,chartIndicators:{structure:false,displacement:false,relativeVolume:false,fvg:false},alertPreferences:{desktop:false,quietStart:'22:00',quietEnd:'08:00'}};}
function fail(message){throw Error(message);}
function text(value,max,label){if(typeof value!=='string'||!value.trim()||value.length>max)fail(label+' is missing or too long.');return value.trim();}
function id(value){return text(value,80,'Identifier');}
function symbols(value,max,label){if(!Array.isArray(value)||value.length>max||value.some(s=>!symbolPattern.test(s)))fail('Invalid '+label+'.');return [...new Set(value)];}
function finiteTime(value){return Number.isSafeInteger(value)&&value>=0;}
export function validateExperience(input){
 if(!input||typeof input!=='object'||Array.isArray(input))fail('Invalid workspace experience.');
 const out={...defaultExperience(),...input};
 if(Object.keys(input).some(key=>!Object.hasOwn(defaultExperience(),key)))fail('Unknown workspace experience field.');
 if(!Array.isArray(out.views)||out.views.length>30)fail('Keep at most 30 saved views.');
 out.views=out.views.map(view=>({id:id(view.id),name:text(view.name,60,'View name'),options:normalizeScannerOptions(view.options),filters:{query:String(view.filters?.query||'').slice(0,80),sector:String(view.filters?.sector||'all').slice(0,60),direction:['all','bullish','bearish'].includes(view.filters?.direction)?view.filters.direction:'all',sort:['score','score-asc','change','change-asc','symbol','rr','rr-asc'].includes(view.filters?.sort)?view.filters.sort:'score'}}));
 if(!Array.isArray(out.alertRules)||out.alertRules.length>50)fail('Keep at most 50 alert rules.');
 out.alertRules=out.alertRules.map(rule=>{if(!symbolPattern.test(rule.symbol)||!alertTypes.includes(rule.type)||typeof rule.enabled!=='boolean')fail('Invalid alert rule.');if(['price-above','price-below','rank-above'].includes(rule.type)&&(!(rule.value>0)||!Number.isFinite(rule.value)))fail('Set a positive alert threshold.');if(rule.type==='rank-above'&&!Number.isSafeInteger(rule.value))fail('Set a whole-number rank threshold.');return {id:id(rule.id),symbol:rule.symbol,type:rule.type,value:['rank-above','price-above','price-below'].includes(rule.type)?Number(rule.value):null,enabled:rule.enabled};});
 if(!Array.isArray(out.annotations)||out.annotations.length>1000)fail('Keep at most 1,000 chart notes.');
 out.annotations=out.annotations.map(note=>{if(!symbolPattern.test(note.symbol)||!datePattern.test(note.sessionDate)||!['note','level'].includes(note.kind)||!finiteTime(note.createdAt)||!finiteTime(note.updatedAt))fail('Invalid chart note.');if(note.kind==='level'&&(!(note.price>0)||!Number.isFinite(note.price)))fail('Set a positive level price.');return {id:id(note.id),symbol:note.symbol,sessionDate:note.sessionDate,kind:note.kind,price:note.kind==='level'?note.price:null,text:text(note.text,2000,'Note'),createdAt:note.createdAt,updatedAt:note.updatedAt};});
 for(const key of ['views','alertRules','annotations'])if(new Set(out[key].map(row=>row.id)).size!==out[key].length)fail('Duplicate '+key+' identifiers.');
 out.compareSymbols=symbols(out.compareSymbols,4,'comparison symbols');out.recents=symbols(out.recents,12,'recent symbols');
 if(!Array.isArray(out.tipsDismissed)||out.tipsDismissed.length>30||out.tipsDismissed.some(t=>typeof t!=='string'||t.length>60))fail('Invalid dismissed tips.');
 for(const key of ['onboardingComplete','freezeEnabled'])if(typeof out[key]!=='boolean')fail('Invalid '+key+'.');
 for(const key of ['seenAlertAt','seenChangeAt'])if(!finiteTime(out[key]))fail('Invalid read timestamp.');
 if(!out.chartIndicators||Object.keys(out.chartIndicators).some(key=>!['structure','displacement','relativeVolume','fvg'].includes(key)))fail('Invalid chart indicators.');for(const key of ['structure','displacement','relativeVolume','fvg'])if(typeof out.chartIndicators[key]!=='boolean')fail('Invalid chart indicator toggle.');
 if(!out.alertPreferences||typeof out.alertPreferences.desktop!=='boolean'||!clockPattern.test(out.alertPreferences.quietStart)||!clockPattern.test(out.alertPreferences.quietEnd))fail('Invalid alert preferences.');
 out.alertPreferences={desktop:out.alertPreferences.desktop,quietStart:out.alertPreferences.quietStart,quietEnd:out.alertPreferences.quietEnd};return out;
}
export function readExperience(value){try{return validateExperience(value||defaultExperience());}catch{return defaultExperience();}}
export function annotationContext(notes,symbol,sessionDate){return notes.filter(note=>note.symbol===symbol&&note.sessionDate===sessionDate).sort((a,b)=>b.updatedAt-a.updatedAt);}
