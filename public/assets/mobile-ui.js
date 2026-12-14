import {MOBILE_NAV_QUERY} from './viewport-layout.js';
export function mountMobileNavigation(){
 if(document.getElementById('mobile-menu-toggle'))return;
 const bar=document.querySelector('.topbar'),original=document.querySelector('.main-nav'),media=matchMedia(MOBILE_NAV_QUERY);
 const toggle=document.createElement('button');toggle.id='mobile-menu-toggle';toggle.className='icon-button';toggle.type='button';toggle.setAttribute('aria-label','Open navigation');toggle.setAttribute('aria-controls','mobile-navigation');toggle.setAttribute('aria-expanded','false');toggle.innerHTML='<svg class="nav-icon" aria-hidden="true"><use href="/assets/source-icons.svg#list"></use></svg>';
 const panel=document.createElement('nav');panel.id='mobile-navigation';panel.setAttribute('aria-label','All pages');panel.hidden=true;for(const link of original.querySelectorAll('a')){const clone=link.cloneNode(true);for(const node of clone.querySelectorAll('[id]'))node.removeAttribute('id');panel.appendChild(clone);}
 const backdrop=document.createElement('button');backdrop.type='button';backdrop.className='mobile-navigation-backdrop';backdrop.setAttribute('aria-label','Close navigation');backdrop.hidden=true;
 bar.insertBefore(toggle,original);document.body.append(backdrop,panel);
 function close(focus=false){panel.hidden=true;backdrop.hidden=true;toggle.setAttribute('aria-expanded','false');toggle.setAttribute('aria-label','Open navigation');if(focus)toggle.focus();}
 function sync(){const view=location.hash.slice(1)||'home';for(const link of panel.querySelectorAll('a')){const source=original.querySelector('[data-view='+link.dataset.view+']');link.setAttribute('aria-label',source.getAttribute('aria-label'));link.querySelector('.nav-label').textContent=source.querySelector('.nav-label').textContent;const active=link.dataset.view===view;link.classList.toggle('active',active);if(active)link.setAttribute('aria-current','page');else link.removeAttribute('aria-current');}}
 toggle.onclick=()=>{if(!panel.hidden){close();return;}sync();panel.hidden=false;backdrop.hidden=false;toggle.setAttribute('aria-expanded','true');toggle.setAttribute('aria-label','Close navigation');panel.querySelector('a[aria-current]')?.focus();};
 panel.addEventListener('click',event=>{if(event.target.closest('a'))close();});backdrop.onclick=()=>close(true);
 document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!panel.hidden){event.preventDefault();close(true);}});
 window.addEventListener('hashchange',()=>{sync();close();});media.addEventListener('change',()=>close());sync();

}
