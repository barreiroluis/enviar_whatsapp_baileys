# whatsapp-baileys

Servicio de transporte WhatsApp con Baileys + API HTTP y consumidor de la cola de CuotaFácil.
CuotaFácil decide destinatarios, importes, textos y horarios. Node no consulta datos financieros.

## Requisitos

- Node.js 20.9+
- NPM
- API de CuotaFácil configurada con un token por empresa
- Almacenamiento persistente para sesiones, `queue-acks` y `api-outbox`

## Instalacion

```bash
npm install
cp .env.example .env
```

Configura tus variables en `.env`.

Define `TIME=America/Argentina/Buenos_Aires` para los timestamps de transporte.
Los horarios y vencimientos de recordatorios los controla CuotaFácil por empresa.

## Ejecutar

```bash
npm start
```

Por defecto levanta en `http://localhost:3000`.

## Limpieza automatica de logs

La carpeta `logs/` conserva por defecto los ultimos 7 dias de archivos
`history-AAAA-MM-DD.log`. La limpieza se ejecuta al iniciar, al escribir y
cada hora, incluso si no hay actividad.

```dotenv
LOG_RETENTION_DAYS=7
LOG_MAX_SIZE_MB=5
LOG_ERROR_MAX_FILES=3
```

`history-*.log`, `latest.log` y `lasted.log` tienen un limite de 5 MiB por
archivo. Al llenarse, se descartan las lineas mas antiguas para conservar las
recientes; un mensaje individual que exceda el limite se recorta.
`latest.log` y `lasted.log` se reinician con el servicio.
`error.log` rota por tamano y conserva hasta 3 archivos en total, incluyendo
el activo. La retencion por dias se aplica a los historiales diarios.
Los valores deben ser enteros positivos; un valor invalido usa el predeterminado.

Sube los cambios y reinicia el servicio para aplicarlos en el servidor.
Los historiales vencidos se eliminan tambien en ese primer inicio.

## Endpoints

- `GET /health`: estado general del servidor y cuentas cargadas
- `GET /accounts`: lista cuentas de notificacion de la empresa
- `POST /accounts`: crea una cuenta adicional de notificacion
- `GET /accounts/:account_key/qr`: stream SSE con QR de una cuenta especifica
- `DELETE /accounts/:account_key`: da de baja la cuenta y elimina su sesion local
- `GET /qr`: stream SSE con el QR de vinculacion
- `POST /send`: persiste un mensaje idempotente y solicita su despacho inmediato (o devuelve 202 pendiente).
- `POST /run-cron-now`: procesa la cola preparada por CuotaFácil (compatibilidad del botón existente)

Compatibilidad:

- `GET /qr` sigue usando la cuenta `default`.
- `POST /send` sin `account_key` ni `id_sucursal` sigue usando la cuenta `default`.
- La cuenta `default` mantiene `WA_SESSION_PATH`, por lo que las sesiones actuales no se mueven.
- Las cuentas adicionales usan subcarpetas por `account_key`.

## Cola centralizada de CuotaFácil

No hace falta actualizar el egg ni agregar variables de entorno. El repositorio
incluye la URL pública de CuotaFácil y los directorios predeterminados en
`config/runtime.js`.

Al reiniciar desde CuotaFácil, PHP verifica el servidor de la empresa y entrega
su configuración mediante la API de archivos de Pterodactyl:

```
sessions/.cuotafacil/api.json
```

Ese archivo privado contiene versión, ID de empresa, URL y token derivado. Está
protegido con permisos 600 dentro de una carpeta 700, ignorado por Git y preservado
por la limpieza de autenticación de WhatsApp. El secreto maestro nunca sale de PHP.
La Client API del panel necesita permisos para listar, crear, escribir, leer y
cambiar permisos de archivos. El archivo nunca se sirve desde `public/`.

Si la configuración llega mientras Node ya está iniciado, el consumidor la detecta
en su siguiente consulta. Para cambiar un token ya cargado, reiniciar desde CuotaFácil.
Reiniciar desde Pterodactyl reutiliza el archivo privado existente.

Los valores predeterminados son URL
`https://cuotafacil.com/include/notificaciones_cola_api.php`, ACKs en `./queue-acks`
y eventos en `./api-outbox`. Se conservan las variables `CF_QUEUE_URL`,
`CF_QUEUE_TOKEN`, `CF_QUEUE_ACK_DIR`, `CF_API_OUTBOX_DIR` como alternativa manual.
El archivo privado prevalece sobre URL, identidad y token antiguos del entorno.
`CF_RUNTIME_CONFIG_PATH` permite cambiar su ubicación en instalaciones especiales.

Cada treinta segundos el consumidor retira trabajos de uno en uno. PHP verifica
criterios y recalcula el mensaje al reservarlo. Node sólo recibe `to`, `message`,
`account_key` y una reserva; envía y confirma el ID de WhatsApp. Si la cuenta
indicada no está conectada, puede usar la cuenta default autorizada en el trabajo.
El límite por empresa y el horario se aplican en PHP aunque haya varias instancias.

Conservar `queue-acks` en almacenamiento persistente. Guarda confirmaciones pendientes,
no mensajes para reenviar. Al reiniciar se confirman primero esos resultados.
Una desconexión comprobada antes del despacho permite reintento; un resultado
incierto no se reenvía automáticamente. La reserva vencida se revisa en CuotaFácil.
La cola financiera y el reporte diario ya no se generan dentro de Node.

`/health` informa `notification_mode: "cuotafacil-api"` y `queue_configured`.
Sin token privado ni token por entorno, el proceso informa su estado, pero no gestiona cuentas ni envía mensajes.
`WA_INTERNAL_CRON_ENABLED` es obsoleta y nunca activa el cron financiero viejo.
La API `/send` admite recibos y otros avisos con `Idempotency-Key` estable. Los helpers PHP persisten directamente en la cola antes de despertar al bot.

Para migrar: preparar esquema y cron PHP, desplegar Node y reiniciar desde
CuotaFácil para entregar la configuración privada; finalmente activar la empresa. No ejecutar
el cron viejo junto a la cola nueva. El procedimiento completo está en
`cuotafacil.com/docs/notificaciones-centralizadas.md`.

## Todo el acceso a datos por API

Node no distribuye driver MySQL, no abre conexiones de base de datos y no usa
`DATABASE` ni `SQL_*`. La misma API autenticada de CuotaFácil atiende:

- `accounts.list`, `accounts.resolve`, `accounts.create`, `accounts.status`, `accounts.delete`.
- `messages.save`: guarda en el CRM un mensaje ya aceptado por WhatsApp.
- `enqueue`, `claim`, `dispatch` y `ack`: persistencia, reserva, autorización de un solo uso y confirmación de la cola.

Los mensajes se deduplican por empresa e ID de WhatsApp en PHP. Los eventos de
estado tienen fecha de observación para que los reintentos retrasados no cambien
una cuenta conectada por un estado anterior. Las sesiones de Baileys permanecen
locales; nunca se envían sus archivos de autenticación a esta API.

```dotenv
CF_API_OUTBOX_DIR=./api-outbox
```

Conservar ese directorio al reiniciar. Guarda eventos pendientes de cuentas y
mensajes; si la API falla se sincronizan después, sin repetir el envío WhatsApp.
Cada empresa usa su propia subcarpeta para evitar mezclar eventos si se reutiliza
una instancia. El registro incluye texto y debe mantenerse privado, como las sesiones.
La API puede recibir un registro aceptado antes de que su cuenta se diera de baja.

Para desplegar, actualizar primero PHP y después reiniciar Node con el despliegue
habitual. Su primera solicitud autenticada aplica automáticamente el esquema
pendiente en PHP. No se ejecutan comandos PHP desde Pterodactyl.
El egg existente sigue funcionando: sus variables SQL antiguas no se utilizan.
No se modifican reglas ni variables del egg durante el reinicio. En instancias
nuevas, los campos SQL requeridos por eggs antiguos reciben marcadores sin acceso
a una base real. Sólo PHP accede a la base de datos.

## Manejo de sesiones perdidas

Sólo una conexión `open` permite enviar. Las credenciales guardadas por sí solas
no significan que la cuenta esté conectada. Las operaciones se serializan por
cuenta y los eventos de sockets anteriores se descartan.

- `500 Stream Errored (ack)` reconecta conservando autenticación.
- `440` activa cinco minutos de pausa, también al solicitar QR.
- Los intentos se cuentan en una ventana de diez minutos, incluso si hubo opens breves.
- Una sesión inválida queda `session_lost`; se conserva hasta solicitar QR manualmente.
- `qr_expired` espera que el usuario solicite otro QR.
- Al arrancar se restauran todas las cuentas registradas. El inventario se vuelve
  a consultar cada minuto, sin bloquear el servidor HTTP ni abrir QR automáticos.

Estados SSE: `connected`, `connecting`, `qr`, `disconnected`, `reconnecting`,
`conflict_detected`, `reconnect_cooldown`, `session_lost` y `qr_expired`.

Variables opcionales (todas tienen valores predeterminados y no requieren cambiar el egg):

- `WA_SESSION_PATH` y `WA_MULTI_SESSION_ROOT`: `./sessions`.
- `WA_RECONNECT_DELAY_MS`: `5000`; `WA_MAX_RECONNECT_ATTEMPTS`: `8`.
- `WA_RECONNECT_COOLDOWN_MS` y `WA_CONFLICT_COOLDOWN_MS`: `300000`.
- `WA_STARTUP_TIMEOUT_MS`: `15000`, para autenticación, versión y descargas.

## Recepción y confirmaciones

Los lotes completos de mensajes individuales entrantes, incluidos envoltorios
esporádicos/temporales, se normalizan y persisten con `messages.receive` por API.
Los adjuntos se descargan con límite de 5 MB; si no se pueden descargar se registra
la causa junto al texto. PHP valida el contenido y lo guarda fuera de la raíz
pública. Su descarga requiere sesión, permiso y pertenencia a la empresa.
Los estados del proveedor se guardan con `messages.status` y se muestran en la
cola por separado de la aceptación del envío; un error no provoca un reenvío.
No se imputa un pago automáticamente al recibir un comprobante.

Antes de desplegar Node, actualizar PHP. El esquema se migra automáticamente
por versión al primer acceso, con bloqueo y reintento ante fallos.
Conservar `api-outbox`: ahora también
contiene temporalmente adjuntos entrantes pendientes de sincronizar. Las pruebas
simulan sockets y usan API HTTP aislada; no envían WhatsApp reales.

## Seguridad para repositorio publico

Este proyecto ignora por defecto:

- `.env`
- `sessions/`
- `node_modules/`
- `*.log`

No publiques credenciales reales ni sesiones activas de WhatsApp.

## Fiabilidad y despliegue

Baileys se fija en `7.0.0-rc14`. En despliegues nuevos usar `npm ci` y Node.js 20.9+.
Ejecutar `npm test` antes de desplegar. Verificar QR, reconexion, texto y adjuntos
con una cuenta de prueba antes de actualizar el servicio productivo.

La limpieza de autenticacion conserva las rutas existentes y elimina unicamente
los archivos JSON del directorio de la cuenta. Nunca elimina subdirectorios,
porque la sesion default puede contener las sesiones de otras cuentas.

Si WhatsApp devuelve un ID de mensaje, se conserva la aceptación del envío.
El registro del chat se guarda primero en `api-outbox` y se sincroniza por API
cada diez segundos. Un fallo de esa sincronización no vuelve a enviar el WhatsApp.
La aceptación no confirma la entrega al destinatario.

### Errores de descifrado

Las trazas repetidas `Bad MAC` se agrupan antes de formatearlas o escribirlas en
logs. Los fallos de descifrado no pausan ni cierran automáticamente la cuenta.
El agrupado de trazas no corrige la causa criptográfica subyacente ni garantiza
la recuperación de un mensaje que WhatsApp no vuelva a entregar.
Las pausas por conflicto de sesión y límites de reconexión se mantienen.

### Alta y recreación desde CuotaFácil

CuotaFácil administra creación, recuperación y eliminación del servidor. La primera
entrega del archivo privado aplica un reinicio automático; las consultas con el
archivo ya verificado no lo reescriben ni reinician el bot. No requiere consola
ni nuevas variables del egg. Al recrear se vincula nuevamente la cuenta incluida;
las cuentas adicionales dadas de baja no se reactivan automáticamente.

Sin cuentas conectadas, el consumidor sólo sincroniza ACKs guardados y espera;
no reserva trabajos ni gasta sus intentos mientras falta escanear el QR o dura
una pausa de reconexión. El productor financiero y los criterios siguen en PHP.

### Historial completo de salidas

`messages.save` incluye origen, tipo de contenido e ID de notificación cuando el
envío pertenece a la cola. `/send` respeta `source` de la aplicación (recibos,
pruebas, créditos u otros avisos). CuotaFácil muestra estos registros junto a la
cola en Todos los envíos, sin duplicarlos ni volver a despacharlos. El historial
puede demorarse mientras `api-outbox` esté pendiente. La aceptación del proveedor
se distingue de la entrega/lectura; solicitudes rechazadas antes de obtener ID
no se registran como mensajes aceptados.

### Trazas de actividad API

Cada petición genera un solo registro al recibir su respuesta o fallar, con acción,
estado HTTP y duración. ⬆️ solicitud / ⬇️ respuesta corresponde a llamadas a CuotaFácil;
⬇️ solicitud / ⬆️ respuesta corresponde a llamadas recibidas por el bot.
La consulta de pendientes se realiza cada 30 segundos; `/send` solicita despacho inmediato mediante la misma cola durable.
La sincronización de resultados pendientes se mantiene cada 10 segundos.

### Contrato obligatorio de no duplicación y vigencia

Consultar [el contrato de envíos](docs/contrato-envios-whatsapp.md) antes de cambiar
la cola. `/send` persiste en CuotaFácil, requiere `Idempotency-Key` estable y puede
responder 202 (guardado, no enviado). No hay despacho por fuera de la cola.
Pendientes mayores de 12 horas no se envían; resultados inciertos no se reintentan.
Actualizar primero CuotaFácil y después reiniciar los bots: versiones antiguas no
reciben trabajos sin el contrato `at-most-once-12h-v1`.

Los iconos diferencian actividad de conectividad: 🟢 se reserva al aviso de
WhatsApp listo para enviar; 📡 indica llamadas API correctas a CuotaFácil y 📥
solicitudes atendidas por el bot. 🟠 indica espera/reconexión y 🔴 fallos.

### Respuestas 413 al sincronizar adjuntos

El proxy y PHP deben admitir 8 MiB en `include/notificaciones_cola_api.php` para los
adjuntos entrantes de hasta 5 MiB codificados en base64. Ante HTTP 413, el outbox
conserva el evento completo en `api-outbox/empresa-N/deferred`, espera cinco minutos
y permite avanzar a los siguientes. El plazo persiste al reiniciar. No borra el
adjunto, no cambia la cola de despacho ni vuelve a enviar mensajes WhatsApp.
