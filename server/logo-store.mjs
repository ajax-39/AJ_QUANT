import {readFile,writeFile,mkdir,rename,readdir} from 'node:fs/promises';
import path from 'node:path';
export class LogoStore{
 constructor(root){this.root=root;}
 file(symbol){if(!/^[A-Z0-9&._-]{1,35}$/.test(symbol))throw Error('Invalid logo symbol');return path.join(this.root,symbol+'.image');}
 type(bytes){if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png';if(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP')return 'image/webp';if(bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg';throw Error('Only PNG, WebP and JPEG logos are supported.');}
 async save(symbol,bytes){if(!bytes.length||bytes.length>256*1024)throw Error('Logo must be no larger than 256 KB.');this.type(bytes);const file=this.file(symbol);await mkdir(this.root,{recursive:true});await writeFile(file+'.tmp',bytes);await rename(file+'.tmp',file);return {symbol,stored:true};}
 async list(){try{return (await readdir(this.root)).filter(f=>/^[A-Z0-9&._-]{1,35}\.image$/.test(f)).map(f=>f.slice(0,-6));}catch(e){if(e.code==='ENOENT')return [];throw e;}}
 async read(symbol){const bytes=await readFile(this.file(symbol));return {bytes,type:this.type(bytes)};}
}
