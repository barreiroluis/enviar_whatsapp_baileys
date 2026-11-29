import { promises as fs } from 'node:fs';
import path from 'node:path';

export function createQueueClient({ url, token, empresa, fetchImpl = fetch, onActivity = () => {} }) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' && !(endpoint.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(endpoint.hostname))) {
    throw new Error('CF_QUEUE_URL requiere HTTPS (HTTP sólo en localhost)');
  }
  if (!/^[a-f0-9]{64}$/.test(token) || !Number.isSafeInteger(empresa) || empresa < 1) throw new Error('Configuración de cola inválida');
  return async function request(action, data = {}) {
    const started=Date.now();let httpStatus=null;
    const emit=details=>{try{onActivity({action,id_empresa:empresa,...details});}catch{}};
    emit({phase:'request'});
    try {
    const response = await fetchImpl(endpoint, {
      method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ ...data, action, id_empresa: empresa }),
      signal: AbortSignal.timeout(15000),
    });
    httpStatus=response.status;
    let result;
    try { result = await response.json(); }
    catch {
      const temporary=response.status===408 || response.status===429 || response.status>=500;
      throw Object.assign(new Error(`API de CuotaFácil: HTTP ${response.status}, respuesta no JSON. ${response.status===413 ? 'La solicitud supera el límite de tamaño del servidor o proxy.' : temporary ? 'Servicio temporalmente no disponible; se reintentará automáticamente.' : 'Revisá la URL y la respuesta del servidor.'}`),{code:response.status===413?'CF_API_TOO_LARGE':'CF_API_NON_JSON',status:response.status,retryable:temporary});
    }
    if (!result || typeof result!=='object' || Array.isArray(result)) throw new Error(`API de CuotaFácil: HTTP ${response.status}, formato de respuesta inválido`);
    if (!response.ok || result.ok !== true) throw Object.assign(new Error(`Cola CuotaFácil: HTTP ${response.status} ${result.error || ''}`),{status:response.status,code:response.status===413?'CF_API_TOO_LARGE':'CF_API_ERROR'});
    emit({phase:'response',http_status:httpStatus,duration_ms:Date.now()-started,...(action==='claim' ? {pending_job:Boolean(result.job),...(result.job ? {id_notificacion:result.job.id,account_key:result.job.account_key} : {})} : {}),...(action==='ack' ? {id_notificacion:data.id,result:data.status} : {}),...(action==='dispatch' ? {id_notificacion:data.id,authorized:result.authorized===true} : {}),...(action==='enqueue' ? {id_notificacion:result.id_notificacion,estado:result.estado} : {})});
    return result;
    } catch(error) {emit({phase:'error',http_status:httpStatus,duration_ms:Date.now()-started});throw error;}
  };
}

// El journal guarda ACKs, nunca trabajos para volver a enviar. Si se pierde una
// confirmación, el siguiente arranque confirma el mismo resultado sin reenviar.
export function createAckJournal(directory) {
  return {
    async put(result) {
      await fs.mkdir(directory, { recursive: true, mode: 0o700 });
      const target = path.join(directory, `${result.id}-${result.lease_token}.json`);
      const temp = `${target}.tmp`;
      const handle = await fs.open(temp, 'w', 0o600);
      try { await handle.writeFile(JSON.stringify(result)); await handle.sync(); }
      finally { await handle.close(); }
      await fs.rename(temp, target);
    },
    async entries() {
      try {
        const files = (await fs.readdir(directory)).filter(name => /^\d+-[a-f0-9]{64}\.json$/.test(name));
        return await Promise.all(files.map(async name => ({ name, result: JSON.parse(await fs.readFile(path.join(directory,name),'utf8')) })));
      } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
    },
    async remove(name) { await fs.unlink(path.join(directory,name)); },
  };
}

// CONTRATO docs/contrato-envios-whatsapp.md: persistir -> claim -> dispatch de un uso -> send -> ACK.
// Nunca reenviar tras autorizar, ni renovar el vencimiento del trabajo.
export function createNotificationWorker({ request, journal, send, ready, canClaim = async()=>true, logError = () => {}, pause = ms => new Promise(r => setTimeout(r,ms)), maxJobs = 25 }) {
  let running = false;
  async function flush() {
    for (const entry of await journal.entries()) {
      await request('ack',entry.result);
      await journal.remove(entry.name);
    }
  }
  return {
    async run({id=null}={}) {
      if (running) return { busy: true, sent: 0 };
      running = true;
      let sent = 0;const results=[];
      try {
        await flush();
        for (let i=0;i<(id ? 1 : maxJobs);i++) {
          if (!await canClaim()) return {sent,waiting_connection:true};
          const { job } = await request('claim',{contract_version:'at-most-once-12h-v1',...(id ? {id} : {})});
          if (!job) break;
          if (!Number.isSafeInteger(job.id) || job.id < 1 || !/^[a-f0-9]{64}$/.test(job.lease_token || '')
            || typeof job.to !== 'string' || typeof job.message !== 'string' || !job.message.trim()
            || !/^[a-zA-Z0-9_-]{1,80}$/.test(job.account_key || '')) throw new Error('Trabajo de cola inválido');
          const expires=Date.parse(String(job.expires_at || '').replace(' ','T')+'Z');
          if(!Number.isFinite(expires))throw new Error('Trabajo sin vencimiento verificable');
          const result = { id: job.id, lease_token: job.lease_token };
          let dispatched = false,authorizationRequested=false;
          let timer;
          try {
            let account = job.account_key;
            if (!await ready(account)) {
              if (job.fallback_account_key === 'default' && account !== 'default' && await ready('default')) account = 'default';
              else {
                result.status = 'not_connected';
                result.error = `WhatsApp no conectado (${account})`;
              }
            }
            if (!result.status) {
              if(Date.now()>=expires)throw new Error('Trabajo vencido: no se despacha');
              authorizationRequested=true;
              const authorization=await request('dispatch',{id:job.id,lease_token:job.lease_token});
              if(authorization.authorized!==true){results.push({id:job.id,status:'not_authorized'});continue;}
              dispatched = true;
              if(Date.now()>=expires)throw new Error('Trabajo vencido después de autorizar');
              const accepted = await Promise.race([
                send({ to: job.to, message: job.message, account_key: account, id_notificacion:job.id, expires_at:expires, adjunto:job.adjunto,adjunto_tipo:job.adjunto_tipo,adjunto_mimetype:job.adjunto_mimetype,adjunto_nombre:job.adjunto_nombre, source: job.source || 'cuotafacil-cola' }),
                new Promise((_,reject) => { timer=setTimeout(() => reject(new Error('Tiempo de envío agotado')),45000); }),
              ]);
              if (!accepted?.id_msg) throw new Error('WhatsApp no devolvió un ID de mensaje');
              Object.assign(result,{ status:'sent', id_msg:accepted.id_msg, account_key:accepted.account_key || account, numero_emisor:accepted.numero_emisor });
              sent++;
            }
          } catch (error) {
            // Tras solicitar autorización no inferir un rechazo seguro: una
            // respuesta perdida debe bloquear cualquier reenvío automático.
            result.status = dispatched || authorizationRequested ? 'uncertain' : 'failed';
            result.error = error.message;
          } finally { clearTimeout(timer); }
          try {
            await journal.put(result);
          } catch (error) {
            // Intentar confirmar aun si el disco falla; nunca volver a despachar.
            logError('No se pudo persistir el ACK de la cola', error, result);
            await request('ack',result);
            throw error;
          }
          await flush();
          results.push({id:job.id,status:result.status,id_msg:result.id_msg,account_key:result.account_key});
          if(!id)await pause(700);
        }
        return { sent,results };
      } finally { running = false; }
    },
  };
}
