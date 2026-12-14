import {readScoped} from './account-storage.js';
export function normalizeScannerOptions(input={}){
 if(!input||typeof input!=='object'||Array.isArray(input))input={};
 return {sectorMetric:input.sectorMetric==='median'?'median':'change',window:input.layout!=='responsive'?'day':['day','hour','15m'].includes(input.window)?input.window:'day',benchmark:input.benchmark===true,logos:input.logos===true,showFlat:input.showFlat===true,flatThreshold:Number.isFinite(input.flatThreshold)&&input.flatThreshold>=0&&input.flatThreshold<=5?input.flatThreshold:.1,emphasis:['all','selected','sector','distribution'].includes(input.emphasis)?input.emphasis:'all',focusSymbol:typeof input.focusSymbol==='string'&&/^[A-Z0-9&._-]{1,35}$/.test(input.focusSymbol)?input.focusSymbol:'',sector:typeof input.sector==='string'?input.sector:'all',layout:input.layout==='responsive'?'responsive':'classic',preferredProvider:input.preferredProvider==='kotak-neo'?'kotak-neo':'yahoo'};
}
export function readScannerOptions(){return normalizeScannerOptions(readScoped('scannerOptions',{}));}
