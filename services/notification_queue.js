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
      throw Object.assign(new Error(`API de CuotaFácil: HTTP ${response.status}, respuesta no JSON. ${temporary ? 'Servicio temporalmente no disponible; se reintentará automáticamente.' : 'Revisá la URL y la respuesta del servidor.'}`),{code:'CF_API_NON_JSON',status:response.status,retryable:temporary});
    }
    if (!result || typeof result!=='object' || Array.isArray(result)) throw new Error(`API de CuotaFácil: HTTP ${response.status}, formato de respuesta inválido`);
    if (!response.ok || result.ok !== true) throw new Error(`Cola CuotaFácil: HTTP ${response.status} ${result.error || ''}`);
    emit({phase:'response',http_status:httpStatus,duration_ms:Date.now()-started,...(action==='claim' ? {pending_job:Boolean(result.job),...(result.job ? {id_notificacion:result.job.id,account_key:result.job.account_key} : {})} : {}),...(action==='ack' ? {id_notificacion:data.id,result:data.status} : {})});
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

export function createNotificationWorker({ request, journal, send, ready, canClaim = async()=>true, logError = () => {}, pause = ms => new Promise(r => setTimeout(r,ms)), maxJobs = 25 }) {
  let running = false;
  async function flush() {
    for (const entry of await journal.entries()) {
      await request('ack',entry.result);
      await journal.remove(entry.name);
    }
  }
  return {
    async run() {
      if (running) return { busy: true, sent: 0 };
      running = true;
      let sent = 0;
      try {
        await flush();
        for (let i=0;i<maxJobs;i++) {
          if (!await canClaim()) return {sent,waiting_connection:true};
          const { job } = await request('claim');
          if (!job) break;
          if (!Number.isSafeInteger(job.id) || job.id < 1 || !/^[a-f0-9]{64}$/.test(job.lease_token || '')
            || typeof job.to !== 'string' || typeof job.message !== 'string' || !job.message.trim()
            || !/^[a-zA-Z0-9_-]{1,80}$/.test(job.account_key || '')) throw new Error('Trabajo de cola inválido');
          const result = { id: job.id, lease_token: job.lease_token };
          let dispatched = false;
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
              dispatched = true;
              const accepted = await Promise.race([
                send({ to: job.to, message: job.message, account_key: account, id_notificacion:job.id, source: job.source || 'cuotafacil-cola' }),
                new Promise((_,reject) => { timer=setTimeout(() => reject(new Error('Tiempo de envío agotado')),45000); }),
              ]);
              if (!accepted?.id_msg) throw new Error('WhatsApp no devolvió un ID de mensaje');
              Object.assign(result,{ status:'sent', id_msg:accepted.id_msg, account_key:accepted.account_key || account, numero_emisor:accepted.numero_emisor });
              sent++;
            }
          } catch (error) {
            // El único rechazo seguro después de invocar send es la desconexión
            // comprobada por enviar_mensaje antes de llamar a WhatsApp.
            result.status = error.code === 'WHATSAPP_DISCONNECTED' ? 'not_connected' : (dispatched ? 'uncertain' : 'failed');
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
          await pause(700);
        }
        return { sent };
      } finally { running = false; }
    },
  };
}
