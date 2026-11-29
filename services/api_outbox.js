import { promises as fs } from 'node:fs';
import path from 'node:path';
import { getApiConfig } from '../config/runtime.js';
import { createHash, randomUUID } from 'node:crypto';
import { cuotafacilRequest } from './cuotafacil_api.js';

export function createApiOutbox({ directory, request = cuotafacilRequest, now = Date.now, onDeferred = () => {} }) {
  let flushing;
  const deferred=path.join(directory,'deferred');
  // Sólo eventos de persistencia API, nunca solicitudes para reenviar WhatsApp.
  // El archivo original se conserva íntegro y sobrevive al reinicio.
  async function restoreDue(){
    let names;try{names=await fs.readdir(deferred);}catch(error){if(error.code==='ENOENT')return;throw error;}
    for(const name of names){
      const match=/^(\d+)-(\d+-[a-f0-9]{64}\.json)$/.exec(name);
      if(match && Number(match[1])<=now())await fs.rename(path.join(deferred,name),path.join(directory,match[2]));
    }
  }
  async function flush() {
    if (flushing) return flushing;
    flushing=(async()=>{
      await restoreDue();
      let files;
      try { files=(await fs.readdir(directory)).filter(name=>/^\d+-[a-f0-9]{64}\.json$/.test(name)).sort().slice(0,25); }
      catch(error) { if(error.code==='ENOENT') return; throw error; }
      for(const name of files) {
        const file=path.join(directory,name);
        const event=JSON.parse(await fs.readFile(file,'utf8'));
        try{
          await request(event.action,event.data);
          await fs.unlink(file);
        }catch(error){
          if(error.status!==413)throw error;
          const retryAt=now()+5*60*1000;
          await fs.mkdir(deferred,{recursive:true,mode:0o700});
          await fs.rename(file,path.join(deferred,`${retryAt}-${name}`));
          try{onDeferred({action:event.action,http_status:413,retry_at:new Date(retryAt).toISOString()});}catch{}
        }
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
  return outbox ||= createApiOutbox({onDeferred:event=>console.warn('🟠 Evento API conservado; reintento en 5 minutos sin bloquear los siguientes.',event),directory:path.join(path.resolve(getApiConfig().outboxDir),`empresa-${getApiConfig().empresa}`)});
}
