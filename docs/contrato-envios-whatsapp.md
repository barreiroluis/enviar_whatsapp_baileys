# Contrato de envíos WhatsApp — 29 de noviembre de 2026

Decisión del propietario: centralizar todos los envíos en CuotaFácil, priorizar
no duplicar ante la incertidumbre y no entregar pendientes antiguos después de
una caída del bot. Este contrato es intencional; no eliminar sus controles por
considerarlos errores de reconexión o trabajos perdidos.

## Invariantes

1. CuotaFácil persiste el mensaje en `whatsapp_notificaciones_cola` antes de
   contactar al bot. Node sólo ejecuta trabajos mediante API; no usa SQL.
2. Todo trabajo tiene una identidad estable por empresa. Una clave explícita
   `idempotency_key` identifica la operación comercial y debe reutilizarse en
   todos sus reintentos. Misma clave con distinto contenido se rechaza. No usar
   UUID nuevo, hora actual o contador de intento para repetir la misma operación.
3. La compatibilidad PHP sin clave deduplica permanentemente el contenido exacto
   (destino, texto, cuenta, sucursal, origen y adjunto). Es conservadora: mensajes
   intencionalmente idénticos requieren una clave comercial distinta. No puede
   reconocer como el mismo evento dos contenidos diferentes sin una identidad
   comercial compartida. Los clientes externos de `/send` deben proporcionar
   `Idempotency-Key` o `idempotency_key`; no hay despacho legacy sin clave.
4. El límite es **12 horas desde la creación original del trabajo**, o su
   vencimiento específico o fin del día local si es anterior. Claim, reinicio, reconexión, reintento
   y recreación del servidor nunca renuevan esa fecha. Vencidos se cancelan sin
   envío. No hay recuperación automática de mensajes del día anterior por caída.
5. `claim` reserva exclusivamente. Antes de llamar a WhatsApp el bot solicita
   `dispatch`: una transacción bloquea la fila y graba `dispatch_started_at` una
   única vez. Verifica empresa, token, estado, lease y antigüedad. Respuesta perdida
   o denegada significa NO enviar; nunca asumir autorización por un timeout.
6. Tras autorizar, cualquier error sin aceptación comprobada queda `incierto`.
   No regresa a pendientes, no cambia de cuenta para reenviar y no se habilita
   reintento manual desde la cola. Se permite registrar un ID real ya enviado o
   descartar el caso sin envío. Se prefiere perder un aviso a duplicarlo.
7. Sólo la desconexión constatada **antes** de autorizar puede volver a pendiente,
   sin ampliar las 12 horas. Las confirmaciones atrasadas se guardan como historia;
   nunca disparan otro envío. El journal/outbox guarda resultados, no reenvíos.
8. `ok + queued`/HTTP 202 confirma persistencia, no aceptación por WhatsApp.
   Sólo `sent` con `id_msg` se muestra enviado. Entrega/lectura son estados aparte.
9. Recibos y solicitudes de aplicación intentan despertar inmediatamente al
   consumidor después de persistir. Si no responde, quedan para el ciclo de 30 s.
   No dependen del interruptor ni del horario de recordatorios. Recordatorios y
   reportes mantienen sus controles financieros, horarios, pausas y vigencias.
10. Los pendientes legacy de abonos se cierran preventivamente al migrar porque
    podrían haber sido enviados sin confirmación. No importarlos ni reactivarlos
    automáticamente. Los recibos legacy mayores de 12 h no crean trabajos nuevos.

## Alcance de la garantía

El sistema impide más de una autorización/despacho por trabajo y deduplica
reintentos que conservan su identidad. No promete “exactamente una entrega”:
WhatsApp es externo y puede aceptar un envío cuya confirmación se pierda. Tampoco
puede deduplicar mensajes enviados manualmente fuera del sistema, operaciones con
claves comerciales distintas o dos cuerpos diferentes sin identidad compartida.
Nunca resolver esa incertidumbre con un reenvío automático.

Si hubo una caída prolongada, los colaboradores atienden reclamos manualmente,
revisando primero el chat, la auditoría y los resultados inciertos. Un reclamo no
reactiva los trabajos vencidos; una comunicación manual deliberada es otra
operación y requiere comprobación humana de que no se duplicará.

## Despliegue y cambios futuros

Actualizar CuotaFácil y después reiniciar todos los bots con la versión nueva.
La migración PHP es automática al acceder a la API/cola: no necesita consola de
Pterodactyl. Consumidores sin `contract_version=at-most-once-12h-v1` no reciben
trabajos: esto evita que versiones anteriores salten la autorización. Mientras
no se reinicien, sus recordatorios permanecerán sin despachar y podrán vencer.
No reabrir pendientes históricos durante el despliegue.

Archivos de control: `include/notificaciones_salida_cola.php`,
`include/notificaciones_cola.php`, `include/notificaciones_cola_api.php` y
`services/notification_queue.js` del bot. La ruta `/send` ya no llama directamente
a `enviar_mensaje`. No restaurar el fallback HTTP/legacy que reenviaba tras fallar.

Cambiar identidad, TTL, autorización, reintento o estados exige revisar este
contrato y las pruebas de duplicados, concurrencia, pérdidas de ACK/autorización,
vencimiento antes/después del claim y aislamiento entre empresas.

Los avisos globales de licencia también se guardan en la cola. Su URL debe
identificar inequívocamente una empresa emisora registrada: si no se puede
identificar, fallan cerrados sin elegir otro tenant ni enviar por fuera de la cola.
