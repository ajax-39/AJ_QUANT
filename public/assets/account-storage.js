export function readScoped(key,fallback){return globalThis.OrderbookStorage?.get(key,fallback)??fallback;}
export function saveScoped(key,value){return globalThis.OrderbookStorage?.set(key,value)??false;}
