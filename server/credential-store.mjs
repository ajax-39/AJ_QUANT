import {mkdir,readFile,writeFile,rename,unlink} from 'node:fs/promises';
import path from 'node:path';
export class CredentialStore{
 constructor(root){this.root=path.resolve(root);this.file=path.join(this.root,'kotak-neo.json');this.queue=Promise.resolve();}
 async read(){
  if(process.env.KOTAK_NEO_CONSUMER_KEY)return {token:process.env.KOTAK_NEO_CONSUMER_KEY,source:'environment'};
  try{return {...JSON.parse(await readFile(this.file,'utf8')),source:'local-file'};}catch(error){if(error.code==='ENOENT')return null;throw Error('The locally saved Kotak token could not be read.');}
 }
 async status(){let value;try{value=await this.read();}catch(error){return {saved:false,source:null,adapterState:'pending',message:error.message,error:error.message};}return {saved:!!value?.token,source:value?.source||null,savedAt:value?.savedAt||null,adapterState:'pending',message:value?'Token is configured locally. The future live adapter is not activated.':'No Kotak Neo token is configured.'};}
 save(input){
  const token=typeof input==='string'?input.trim():'';
  if(!/^[\x21-\x7e]{1,4096}$/.test(token))return Promise.reject(Error('Paste a token value of up to 4,096 characters without whitespace.'));
  const task=this.queue.then(async()=>{await mkdir(this.root,{recursive:true});await writeFile(this.file+'.tmp',JSON.stringify({token,savedAt:new Date().toISOString()}),{mode:0o600});await rename(this.file+'.tmp',this.file);return this.status();});this.queue=task.catch(()=>{});return task;
 }
 clear(){const task=this.queue.then(async()=>{if(path.dirname(this.file)!==this.root)throw Error('Invalid credential location');try{await unlink(this.file);}catch(error){if(error.code!=='ENOENT')throw error;}return this.status();});this.queue=task.catch(()=>{});return task;}
}
