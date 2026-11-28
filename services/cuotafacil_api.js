import { createQueueClient } from './notification_queue.js';

let request;
export function apiConfigured(env = process.env) { return Boolean(env.CF_QUEUE_URL && env.CF_QUEUE_TOKEN); }
export async function cuotafacilRequest(action, data = {}) {
  if (!apiConfigured()) throw new Error('API de CuotaFácil sin configurar');
  request ||= createQueueClient({ url:process.env.CF_QUEUE_URL, token:process.env.CF_QUEUE_TOKEN, empresa:Number(process.env.ID_EMPRESA) });
  return request(action,data);
}
