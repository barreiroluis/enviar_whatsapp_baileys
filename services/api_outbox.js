import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getApiConfig } from '../config/runtime.js';
import { createHash, randomUUID } from 'node:crypto';
import { cuotafacilRequest } from './cuotafacil_api.js';

export function createApiOutbox({ directory, request = cuotafacilRequest }) {
  let flushing;
  async function flush() {
    if (flushing) return flushing;
    flushing=(async()=>{
      let files;
      try { files=(await fs.readdir(directory)).filter(name=>/^\d+-[a-f0-9]{64}\.json$/.test(name)).sort().slice(0,25); }
      catch(error) { if(error.code==='ENOENT') return; throw error; }
      for(const name of files) {
        const file=path.join(directory,name);
        const event=JSON.parse(await fs.readFile(file,'utf8'));
        await request(event.action,event.data);
        await fs.unlink(file);
      }
    })();
    try { await flushing; } finally { flushing=null; }
  }
  return {
    flush,
    async publish(action,data) {
      await fs.mkdir(directory,{recursive:true,mode:0o700});
      const key=createHash('sha256').update(randomUUID()).digest('hex');
      const file=path.join(directory,`${Date.now()}-${key}.json`);
      const temp=`${file}.tmp`;
      const handle=await fs.open(temp,'wx',0o600);
      try { await handle.writeFile(JSON.stringify({action,data})); await handle.sync(); }
      finally { await handle.close(); }
      await fs.rename(temp,file);
    },
  };
}

let outbox;
export function getApiOutbox() {
  return outbox ||= createApiOutbox({directory:path.join(path.resolve(getApiConfig().outboxDir),`empresa-${getApiConfig().empresa}`)});
}
