export function createBoardPresentation(){
 let displayed=[],latest=[],displayedMetadata={},latestMetadata={},context='',manual=false,pending=0;
 function apply(){displayed=latest;displayedMetadata=latestMetadata;pending=0;return displayed;}
 return {
  update(rows,nextContext,metadata={}){latest=rows;latestMetadata=metadata;if(context!==nextContext){context=nextContext;manual=false;return apply();}if(manual){pending++;return displayed;}return apply();},
  freeze(value){manual=!!value;return manual?displayed:apply();},apply,
  release(){manual=false;return apply();},
  get state(){return {manual,pending,context,asOf:displayed.length?Math.max(...displayed.map(s=>s.lastCandleAt??s.bars?.at(-1)?.time??0)):null};},
  get latest(){return latest;},get metadata(){return displayedMetadata;}
 };
}
