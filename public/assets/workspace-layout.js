import {SHORT_LANDSCAPE_QUERY} from './viewport-layout.js';
// Move the existing controls: their owners retain listeners, state and identity.
export function mountWorkspaceLayout(){
 const workspace=document.getElementById('workspace'),session=document.querySelector('.session-bar'),market=document.getElementById('market-tools'),tools=document.getElementById('experience-bar');
 if(!workspace||!tools||document.getElementById('landscape-toolbar'))return;
 const originals=[session,market,tools].map(node=>{const anchor=document.createComment('toolbar-position');node.before(anchor);return {node,anchor};});
 const row=document.createElement('div');row.id='landscape-toolbar';row.hidden=true;
 const button=document.createElement('button');button.type='button';button.id='landscape-tools-toggle';button.textContent='Tools';button.setAttribute('aria-expanded','false');button.setAttribute('aria-controls','experience-bar');row.append(button);workspace.prepend(row);
 const disclosure=document.createElement('details');disclosure.id='workspace-controls';disclosure.hidden=true;disclosure.innerHTML='<summary><svg class="nav-icon" aria-hidden="true"><use href="/assets/source-icons.svg#sliders"></use></svg><span>Workspace tools</span><small>Scan, views and alerts</small><svg class="nav-icon disclosure-chevron" aria-hidden="true"><use href="/assets/source-icons.svg#chevron-down"></use></svg></summary><div class="workspace-controls-body"></div>';workspace.prepend(disclosure);let placement='';
 const media=matchMedia(SHORT_LANDSCAPE_QUERY),mobile=matchMedia('(max-width:720px)'),panel=document.createElement('div');panel.id='compact-terminal-panel';row.append(panel);
 const extraAnchors=new Map(),extraActions=document.createElement('div');extraActions.className='compact-global-actions';
 function syncExtras(mode){for(const node of [document.getElementById('global-command-button'),document.querySelector('.ux-activity-button')].filter(Boolean)){if(!extraAnchors.has(node)){const anchor=document.createComment('header-action-position');node.before(anchor);extraAnchors.set(node,anchor);}if(mode==='mobile')extraActions.appendChild(node);else extraAnchors.get(node).after(node);}if(mode==='mobile')panel.prepend(extraActions);button.setAttribute('aria-controls',mode==='mobile'?'compact-terminal-panel':'experience-bar');}
 function close(focus=false){row.classList.remove('tools-open');button.setAttribute('aria-expanded','false');if(focus)button.focus();}
 function sync(){const view=document.body.dataset.view||'home',next=view==='terminal'&&mobile.matches?'mobile':media.matches?'landscape':['home','orderblocks','liquidity','watchlist'].includes(view)?'disclosure':'original';if(next===placement){syncExtras(next);return;}placement=next;close();for(const {node,anchor} of originals)anchor.after(node);row.hidden=true;row.classList.remove('portrait-tools');disclosure.hidden=true;disclosure.open=false;if(next==='mobile'){row.hidden=false;row.classList.add('portrait-tools');row.prepend(market);row.append(button,panel);panel.replaceChildren(session,tools);}else if(next==='landscape'){row.hidden=false;row.prepend(session,market);row.append(tools);}else if(next==='disclosure'){disclosure.hidden=false;disclosure.querySelector('.workspace-controls-body').append(market,tools);}syncExtras(next);}
 window.addEventListener('orderbook-render',sync);
 extraActions.addEventListener('click',()=>close());
 button.onclick=()=>{const open=row.classList.toggle('tools-open');button.setAttribute('aria-expanded',String(open));};
 tools.addEventListener('click',event=>{if(event.target.closest('button'))close();});
 document.addEventListener('pointerdown',event=>{if(!row.contains(event.target))close();});
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&row.classList.contains('tools-open')){event.preventDefault();close(true);}});
 window.addEventListener('hashchange',()=>{close();sync();});media.addEventListener('change',sync);mobile.addEventListener('change',sync);sync();queueMicrotask(sync);
}
