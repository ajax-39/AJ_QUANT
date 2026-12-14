(function(){
 const id=document.documentElement.dataset.accountId||'',prefix=id?'orderbook.user.'+id+'.':'orderbook.anonymous.',memory=new Map();
 function get(key,fallback){try{const raw=localStorage.getItem(prefix+key);return raw==null?(memory.has(key)?memory.get(key):fallback):(JSON.parse(raw)??fallback);}catch{return memory.has(key)?memory.get(key):fallback;}}
 function local(key,value){memory.set(key,value);try{localStorage.setItem(prefix+key,JSON.stringify(value));return true;}catch{return false;}}
 window.OrderbookStorage={id,prefix,get,local,set(key,value){const cached=local(key,value),owner=window.OrderbookAccountData||(parent!==window&&parent.OrderbookStorage?.id===id?parent.OrderbookAccountData:null);owner?.persist(key,value);return cached||!!owner;}};
})();
