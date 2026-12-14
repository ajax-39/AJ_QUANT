import {randomBytes} from 'node:crypto';
import {writeFile,mkdir} from 'node:fs/promises';
import path from 'node:path';
const args=process.argv.slice(2),output=args[args.indexOf('--output')+1];
if(!args.includes('--output')||!output||output.startsWith('--')){console.error('Usage: node scripts/create-admin.mjs --output /private/path/initial-admin.json');process.exit(1);}
const file=path.resolve(output);await mkdir(path.dirname(file),{recursive:true,mode:0o700});await writeFile(file,JSON.stringify({username:'admin',name:'Orderblock administrator',password:randomBytes(30).toString('base64url')},null,2)+'\n',{flag:'wx',mode:0o600});console.log('Initial administrator credentials saved to '+file+'. Set ORDERBOOK_BOOTSTRAP_ADMIN to this path before the first server start. Keep this file private; the password is not printed.');
