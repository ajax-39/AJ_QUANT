// Keep pending, unavailable and genuinely empty market views separate.
export function marketPageState({hasSnapshot,initialLoading,status,error,analyzing}){
 if(hasSnapshot)return 'ready';
 if(error||status?.finishedAt&&!status.refreshing&&!status.available)return 'unavailable';
 if(initialLoading||analyzing||!status||status.refreshing)return 'loading';
 return 'unavailable';
}
export function setPageState(root,state){
 root.dataset.pageState=state;
 root.setAttribute('aria-busy',String(state==='loading'));
 const skeleton=root.querySelector(':scope > .page-skeleton');
 if(skeleton)skeleton.hidden=state!=='loading';
 let error=root.querySelector(':scope > .page-load-error');
 if(state==='unavailable'&&!error){
  error=document.createElement('div');error.className='page-load-error empty-state';
  error.innerHTML='<h3>Market data unavailable</h3><p>Retry the provider, or use Data source to import a session.</p><button type="button" class="button subtle" data-retry-market>Retry data</button>';
  root.appendChild(error);
 }
 if(error)error.hidden=state!=='unavailable';
}
