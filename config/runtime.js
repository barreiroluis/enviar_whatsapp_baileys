import { readFileSync } from 'node:fs';
import path from 'node:path';

export const API_DEFAULTS = Object.freeze({
  url:'https://cuotafacil.com/include/notificaciones_cola_api.php',
  ackDir:'./queue-acks',outboxDir:'./api-outbox',
  privateFile:'./sessions/.cuotafacil/api.json',
});
const cache=new Map();

// El archivo privado prevalece sobre valores viejos del entorno. Nunca contiene
// el secreto maestro de PHP. Sólo se cachea cuando existe y es válido.
export function getApiConfig(env = process.env) {
  const file=path.resolve(env.CF_RUNTIME_CONFIG_PATH || API_DEFAULTS.privateFile);
  let runtime=cache.get(file);
  if (!runtime) {
    let text;
    try { text=readFileSync(file,'utf8'); }
    catch(error) { if(error.code!=='ENOENT') throw new Error('No se pudo leer la configuración privada de CuotaFácil'); }
    if (text!==undefined) {
      try { runtime=JSON.parse(text); }
      catch { throw new Error('La configuración privada de CuotaFácil no es JSON válido'); }
      if (!runtime || typeof runtime!=='object' || Array.isArray(runtime) || runtime.version!==1 || !Number.isSafeInteger(runtime.id_empresa) || runtime.id_empresa<1
        || !/^[a-f0-9]{64}$/.test(runtime.token || '') || typeof runtime.url!=='string') {
        throw new Error('La configuración privada de CuotaFácil es inválida');
      }
      let url;
      try { url=new URL(runtime.url); } catch { throw new Error('URL privada de CuotaFácil inválida'); }
      if (url.protocol!=='https:' || url.username || url.password) throw new Error('La URL privada de CuotaFácil requiere HTTPS');
      cache.set(file,runtime);
    }
  }
  return {
    empresa:runtime?.id_empresa ?? Number(env.ID_EMPRESA || 0),
    token:runtime?.token ?? env.CF_QUEUE_TOKEN ?? '',
    url:runtime?.url ?? (env.CF_QUEUE_URL?.trim() || API_DEFAULTS.url),
    ackDir:env.CF_QUEUE_ACK_DIR || API_DEFAULTS.ackDir,
    outboxDir:env.CF_API_OUTBOX_DIR || API_DEFAULTS.outboxDir,
    source:runtime ? 'private-file' : 'environment',
  };
}
