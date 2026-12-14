import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {gzip,gunzip} from 'node:zlib';
import {promisify} from 'node:util';
import {createHash} from 'node:crypto';
import path from 'node:path';
const zip=promisify(gzip),unzip=promisify(gunzip);
export class ArtifactStore{
 constructor(root){this.root=root;this.queue=Promise.resolve();}
 async list(){try{return JSON.parse(await readFile(path.join(this.root,'index.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return [];throw e;}}
 save(value){const job=this.queue.then(async()=>{const bytes=Buffer.from(JSON.stringify(value)),hash=createHash('sha256').update(bytes).digest('hex'),items=await this.list();if(items.some(i=>i.hash===hash))return hash;await mkdir(this.root,{recursive:true});const file=path.join(this.root,hash+'.json.gz');await writeFile(file+'.tmp',await zip(bytes));await rename(file+'.tmp',file);items.push({hash,date:value.date,source:value.source,reference:value.reference,rows:value.rows.length});await writeFile(path.join(this.root,'index.json.tmp'),JSON.stringify(items));await rename(path.join(this.root,'index.json.tmp'),path.join(this.root,'index.json'));return hash;});this.queue=job.catch(()=>{});return job;}
 async get(hash){if(!/^[a-f0-9]{64}$/.test(hash))throw Error('Invalid archive identifier');const bytes=await unzip(await readFile(path.join(this.root,hash+'.json.gz')));if(createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('Archive integrity check failed');return JSON.parse(bytes);}
}
