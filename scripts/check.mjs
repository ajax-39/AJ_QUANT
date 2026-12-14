import {readdir} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
async function check(folder){for(const item of await readdir(folder,{withFileTypes:true})){const file=path.join(folder,item.name);if(item.isDirectory())await check(file);else if(/\.(mjs|js)$/.test(file)){const result=spawnSync(process.execPath,['--check',file],{stdio:'inherit'});if(result.status!==0)process.exit(result.status||1);}}}
for(const folder of ['server','public/assets','tests','scripts'])await check(folder);
const result=spawnSync(process.execPath,['--check','server.mjs'],{stdio:'inherit'});if(result.status!==0)process.exit(result.status||1);
console.log('All application, server, script and test modules passed syntax checks.');
