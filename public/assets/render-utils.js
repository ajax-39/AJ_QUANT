export const yieldToBrowser=()=>globalThis.scheduler?.yield?globalThis.scheduler.yield():new Promise(resolve=>setTimeout(resolve,0));

// Keep existing animated nodes and chart canvases when updating their content.
export function patchMarkup(container,markup){
 if(container._renderMarkup===markup)return false;
 const range=document.createRange();range.selectNodeContents(container);
 reconcile(container,range.createContextualFragment(markup));container._renderMarkup=markup;return true;
}
function key(node){if(node.nodeType!==1)return null;const value=node.getAttribute('data-render-key')||node.getAttribute('data-nr-stock')||node.getAttribute('data-mini-stock')||node.id;return value?node.localName+'|'+(node.getAttribute('class')||'').split(' ')[0]+'|'+value:null;}
function reconcile(parent,next){
 const original=[...parent.childNodes],keyed=new Map(original.map(node=>[key(node),node]).filter(([value])=>value)),retained=new Set();let cursor=parent.firstChild;
 for(const source of [...next.childNodes]){
  const identity=key(source);let node=identity?keyed.get(identity):cursor;
  if(node&&(retained.has(node)||node.nodeType!==source.nodeType||node.nodeName!==source.nodeName||(!identity&&key(node))))node=null;
  if(!node){node=source.cloneNode(true);parent.insertBefore(node,cursor);}else{
   if(node!==cursor){if(parent.moveBefore)parent.moveBefore(node,cursor);else parent.insertBefore(node,cursor);}
   if(node.nodeType===1){
    const keepChart=node.classList.contains('nr-popup-chart')||node.classList.contains('ichart')&&source.getAttribute('data-render-key')==='inspector-chart'||node.hasAttribute('data-mini-stock')&&!source.childNodes.length;
    // The chart renderer owns its palette marker, loading state, accessibility
    // attributes and canvases. Reusing its host must retain all of that state.
    if(!keepChart){for(const attr of [...node.attributes])if(!source.hasAttribute(attr.name))node.removeAttribute(attr.name);for(const attr of [...source.attributes])if(node.getAttribute(attr.name)!==attr.value)node.setAttribute(attr.name,attr.value);reconcile(node,source);}
   }else if(node.nodeValue!==source.nodeValue)node.nodeValue=source.nodeValue;
  }
  retained.add(node);cursor=node.nextSibling;
 }
 for(const node of original)if(!retained.has(node))node.remove();
}

const fields=['time','open','high','low','close','volume'];
export function seriesUpdateStart(previous,next){
 if(!previous?.length||next.length<previous.length||previous.at(-1).time!==next[previous.length-1]?.time)return null;
 for(let i=0;i<previous.length-1;i++)if(fields.some(key=>previous[i][key]!==next[i][key]))return null;
 return previous.length-1;
}
