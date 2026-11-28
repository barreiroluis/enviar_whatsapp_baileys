import { logApiActivity } from './api_activity.js';
import { getApiConfig } from '../config/runtime.js';
import { createQueueClient } from './notification_queue.js';

let request;
export function apiConfigured(env = process.env) { const cfg=getApiConfig(env); return Boolean(cfg.token && cfg.empresa>0); }
export async function cuotafacilRequest(action, data = {}) {
  if (!apiConfigured()) throw new Error('API de CuotaFácil sin configurar');
  request ||= createQueueClient({...getApiConfig(),onActivity:logApiActivity});
  return request(action,data);
}
