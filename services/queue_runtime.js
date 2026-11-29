import { logApiActivity } from './api_activity.js';
import path from 'node:path';
import { getApiConfig } from '../config/runtime.js';
import { apiConfigured } from './cuotafacil_api.js';
import { createAckJournal, createNotificationWorker, createQueueClient } from './notification_queue.js';
import { enviar_mensaje } from './enviar_mensaje.js';
import { isWhatsAppReady, initWhatsApp, listWhatsAppRuntimeAccounts } from '../whatsapp.js';
import { logError } from '../utils/logger.js';

let worker;
export function queueConfigured(env = process.env) {
  return apiConfigured(env);
}
export async function processNotificationQueue(options={}) {
  if (!queueConfigured()) return { configured: false, sent: 0 };
  if (!worker) worker = createNotificationWorker({
    request: createQueueClient({...getApiConfig(),onActivity:logApiActivity}),
    journal: createAckJournal(path.resolve(getApiConfig().ackDir)),
    send: enviar_mensaje,
    canClaim: async()=>listWhatsAppRuntimeAccounts().some(account=>account.connected),
    ready: async account => { await initWhatsApp(account); return isWhatsAppReady(account); },
    logError,
  });
  return { configured: true, ...await worker.run(options) };
}
