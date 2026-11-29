import 'dotenv/config';
import app from './server.js';
import { getApiOutbox } from './services/api_outbox.js';
import { getNotificationAccounts } from './services/notification_accounts.js';
import { initWhatsApp, restoreAccounts } from './whatsapp.js';
import { logError, setupConsoleLogging } from './utils/logger.js';
import { resolveAppTimeZone } from './utils/timezone.js';
import { processNotificationQueue, queueConfigured } from './services/queue_runtime.js';

setupConsoleLogging();
process.env.TZ = resolveAppTimeZone();
process.on('unhandledRejection', reason => logError('UnhandledRejection', reason instanceof Error ? reason : new Error(String(reason))));
process.on('uncaughtException', error => logError('UncaughtException', error));

// Node sólo despacha trabajos preparados por CuotaFácil. Sin consultas financieras,
// selección de clientes, armado de mensajes ni cron de reportes en este proceso.
let restoring=false;
async function restore() {
  if(restoring)return;
  restoring=true;
  try {
    if(queueConfigured())await restoreAccounts(await getNotificationAccounts());
  } catch(error) {logError('No se pudo restaurar el inventario de WhatsApp; se reintentará',error);}
  finally {try {await initWhatsApp();} catch(error) {logError('No se pudo restaurar la cuenta principal',error);} restoring=false;}
}
app.listen(process.env.PORT || 3000, () => {
  // Señal de disponibilidad esperada por el egg actual de Pterodactyl.
  console.log('Server started successfully.');
  console.log(`API WhatsApp iniciada. Cola CuotaFácil: ${queueConfigured() ? 'configurada' : 'sin configurar'}`);
  if (process.env.WA_INTERNAL_CRON_ENABLED && !['0','false','no','off'].includes(process.env.WA_INTERNAL_CRON_ENABLED.toLowerCase())) {
    console.warn('WA_INTERNAL_CRON_ENABLED es obsoleta: los recordatorios se generan exclusivamente en CuotaFácil.');
  }
  const consume = () => processNotificationQueue().catch(error => logError('Error consumiendo cola CuotaFácil',error));
  const synchronize = () => {
    if (!queueConfigured()) return;
    return getApiOutbox().flush().catch(error => logError('Sincronización pendiente con CuotaFácil',error));
  };
  void restore();
  setInterval(() => {void restore();},60000);
  synchronize(); consume();
  setInterval(synchronize,10000);
  setInterval(consume,30000);
});
