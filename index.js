import 'dotenv/config';
import app from './server.js';
import { getApiOutbox } from './services/api_outbox.js';
import { getNotificationAccounts } from './services/notification_accounts.js';
import { initWhatsApp } from './whatsapp.js';
import { logError, setupConsoleLogging } from './utils/logger.js';
import { resolveAppTimeZone } from './utils/timezone.js';
import { processNotificationQueue, queueConfigured } from './services/queue_runtime.js';

setupConsoleLogging();
process.env.TZ = resolveAppTimeZone();
process.on('unhandledRejection', reason => logError('UnhandledRejection', reason instanceof Error ? reason : new Error(String(reason))));
process.on('uncaughtException', error => logError('UncaughtException', error));

// Node sólo despacha trabajos preparados por CuotaFácil. Sin consultas financieras,
// selección de clientes, armado de mensajes ni cron de reportes en este proceso.
(async () => {
  if (queueConfigured()) {
    try { await getNotificationAccounts(); }
    catch(error) { logError('No se pudo cargar el inventario de CuotaFácil',error); }
  }
  await initWhatsApp();
  app.listen(process.env.PORT || 3000, () => {
    console.log(`API WhatsApp iniciada. Cola CuotaFácil: ${queueConfigured() ? 'configurada' : 'sin configurar'}`);
    if (process.env.WA_INTERNAL_CRON_ENABLED && !['0','false','no','off'].includes(process.env.WA_INTERNAL_CRON_ENABLED.toLowerCase())) {
      console.warn('WA_INTERNAL_CRON_ENABLED es obsoleta: los recordatorios se generan exclusivamente en CuotaFácil.');
    }
    if (!queueConfigured()) return;
    const consume = () => processNotificationQueue().catch(error => logError('Error consumiendo cola CuotaFácil',error));
    const synchronize = () => getApiOutbox().flush().catch(error => logError('Sincronización pendiente con CuotaFácil',error));
    synchronize(); consume();
    setInterval(() => { synchronize(); consume(); },10000);
  });
})();
