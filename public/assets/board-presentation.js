export function createBoardPresentation(options={}){
 const throttleMs=Number(options.throttleMs||0);
 let displayed=[],latest=[],displayedMetadata={},latestMetadata={},context='',manual=false,pending=0,lastAppliedAt=0;
 function apply(){displayed=latest;displayedMetadata=latestMetadata;pending=0;lastAppliedAt=Date.now();return displayed;}
 return {
  update(rows,nextContext,metadata={}){
   latest=rows;latestMetadata=metadata;
   if(context!==nextContext){context=nextContext;manual=false;return apply();}
   if(manual){pending++;return displayed;}
   if(throttleMs>0&&displayed.length>0&&Date.now()-lastAppliedAt<throttleMs){pending++;return displayed;}
   return apply();
  },
  freeze(value){manual=!!value;return manual?displayed:apply();},apply,
  release(){manual=false;return apply();},
  get state(){return {manual,pending,context,lastAppliedAt,asOf:displayed.length?Math.max(...displayed.map(s=>s.lastCandleAt??s.bars?.at(-1)?.time??0)):null};},
  get latest(){return latest;},get metadata(){return displayedMetadata;}
 };
}
