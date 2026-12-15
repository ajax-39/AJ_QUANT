export function mountTerminalFocus(app){
 const targets={
  terminal:{button:document.getElementById('terminal-focus'),frame:document.getElementById('source-terminal'),viewNode:document.getElementById('terminal-view')},
  tredye:{button:document.getElementById('tredye-focus'),frame:document.getElementById('tredye-terminal'),viewNode:document.getElementById('tredye-view')},
  blockradar:{button:document.getElementById('blockradar-focus'),frame:document.getElementById('blockradar-terminal'),viewNode:document.getElementById('blockradar-view')},
  marketlab:{button:document.getElementById('marketlab-focus'),frame:document.getElementById('marketlab-terminal'),viewNode:document.getElementById('marketlab-view')},
 };
 const valid=Object.entries(targets).filter(([,t])=>t.button&&t.frame&&t.viewNode);
 if(!valid.length)return;
 let activeView=null;
 const activeTarget=()=>activeView?targets[activeView]:targets[app.getState().view]||null;
 const control=document.createElement('label');control.id='focus-layout-switch';control.hidden=true;control.innerHTML='<span>Classic</span><input id="focus-layout" type="checkbox" role="switch" aria-label="Use Modern terminal view"><i aria-hidden="true"></i><span>Modern</span>';
 valid[0][1].viewNode.appendChild(control);
 const toggle=control.querySelector('input');
 function sync(){
  const cur=activeTarget();
  toggle.checked=app.getOptions().layout!=='classic';
  control.hidden=!activeView;
  if(cur&&control.parentElement!==cur.viewNode)cur.viewNode.appendChild(control);
  for(const [v,t] of valid){
   const on=activeView===v;
   t.button.setAttribute('aria-pressed',String(on));
   t.button.textContent='Focus view';
   const child=t.frame.contentWindow;
   try{if(child?.OrderbookTerminalFocus)child.OrderbookTerminalFocus(on);else child?.postMessage({type:'orderbook-terminal-focus',active:on},location.origin);}catch{}
  }
 }
 function set(nextView){
  activeView=nextView||null;
  document.body.classList.toggle('terminal-focused',!!activeView);
  sync();
  if(activeView){document.querySelector('.display-options')?.removeAttribute('open');document.getElementById('mobile-navigation')?.setAttribute('hidden','');}
  requestAnimationFrame(()=>window.dispatchEvent(new Event('resize')));
 }
 function enter(v){
  if(activeView||app.getState().view!==v)return;
  history.pushState({...history.state,orderbookFocus:true},'',location.href);
  set(v);
 }
 function exit(){
  if(!activeView)return;
  const btn=targets[activeView]?.button;
  set(null);
  if(history.state?.orderbookFocus)history.back();
  btn?.focus({preventScroll:true});
 }
 for(const [v,t] of valid){
  t.button.onclick=()=>enter(v);
  t.frame.addEventListener('load',sync);
 }
 toggle.onchange=async()=>{toggle.disabled=true;try{await app.setOptions({layout:toggle.checked?'responsive':'classic'});}catch(error){app.toast(error.message);}finally{toggle.disabled=false;sync();}};
 toggle.onkeydown=event=>{if(!['ArrowLeft','ArrowRight'].includes(event.key))return;event.preventDefault();toggle.checked=event.key==='ArrowRight';toggle.dispatchEvent(new Event('change'));};
 window.addEventListener('popstate',()=>{if(activeView&&!history.state?.orderbookFocus)set(null);});
 window.addEventListener('keydown',event=>{if(event.key==='Escape'&&activeView&&!document.querySelector('dialog[open]')){event.preventDefault();exit();}});
 window.addEventListener('message',event=>{
  if(event.origin!==location.origin)return;
  const match=valid.some(([,t])=>event.source===t.frame.contentWindow);
  if(match&&event.data?.type==='orderbook-exit-focus')exit();
 });
 window.addEventListener('orderbook-render',()=>{
  if(activeView&&app.getState().view!==activeView){
   set(null);
   const state={...history.state};delete state.orderbookFocus;
   history.replaceState(state,'',location.href);
  }
  sync();
 });
 window.OrderbookFocus={enter:()=>enter(app.getState().view),exit,get active(){return !!activeView;}};
 sync();
}
