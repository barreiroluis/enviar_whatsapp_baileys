import path from 'node:path';
import { createAckJournal, createNotificationWorker, createQueueClient } from './notification_queue.js';
import { enviar_mensaje } from './enviar_mensaje.js';
import { getSock, initWhatsApp } from '../whatsapp.js';
import { logError } from '../utils/logger.js';

let worker;
export function queueConfigured(env = process.env) {
  return Boolean(env.CF_QUEUE_URL && env.CF_QUEUE_TOKEN);
}
export async function processNotificationQueue() {
  if (!queueConfigured()) return { configured: false, sent: 0 };
  if (!worker) worker = createNotificationWorker({
    request: createQueueClient({ url:process.env.CF_QUEUE_URL, token:process.env.CF_QUEUE_TOKEN, empresa:Number(process.env.ID_EMPRESA) }),
    journal: createAckJournal(path.resolve(process.env.CF_QUEUE_ACK_DIR || './queue-acks')),
    send: enviar_mensaje,
    ready: async account => { await initWhatsApp(account); return Boolean(getSock(account)?.user); },
    logError,
  });
  return { configured: true, ...await worker.run() };
}
