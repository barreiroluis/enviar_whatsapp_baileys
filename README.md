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
- `POST /send`: envio de mensaje
- `POST /run-cron-now`: procesa la cola preparada por CuotaFácil (compatibilidad del botón existente)

Compatibilidad:

- `GET /qr` sigue usando la cuenta `default`.
- `POST /send` sin `account_key` ni `id_sucursal` sigue usando la cuenta `default`.
- La cuenta `default` mantiene `WA_SESSION_PATH`, por lo que las sesiones actuales no se mueven.
- Las cuentas adicionales usan subcarpetas por `account_key`.

## Cola centralizada de CuotaFácil

Configurar en cada instancia:

```dotenv
ID_EMPRESA=123
CF_QUEUE_URL=https://cuotafacil.com/include/notificaciones_cola_api.php
CF_QUEUE_TOKEN=<token derivado para esa empresa>
CF_QUEUE_ACK_DIR=./queue-acks
```

CuotaFácil emite el token con `php scripts/notificaciones_cola.php token 123`.
El secreto maestro `WHATSAPP_QUEUE_SECRET` queda exclusivamente en PHP.
La URL debe ser HTTPS; HTTP se permite sólo en localhost para pruebas.
El proxy debe reenviar Authorization y la URL no puede redirigir.

Cada diez segundos el consumidor retira trabajos de uno en uno. PHP verifica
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
Sin URL/token el proceso informa su estado, pero no gestiona cuentas ni envía mensajes.
`WA_INTERNAL_CRON_ENABLED` es obsoleta y nunca activa el cron financiero viejo.
La API `/send` conserva compatibilidad para recibos y otros avisos decididos en PHP.

Para migrar: preparar esquema y cron PHP, detener el Node anterior, configurar y
reiniciar este consumidor, y finalmente activar la empresa en CuotaFácil. No ejecutar
el cron viejo junto a la cola nueva. El procedimiento completo está en
`cuotafacil.com/docs/notificaciones-centralizadas.md`.

## Todo el acceso a datos por API

Node no distribuye driver MySQL, no abre conexiones de base de datos y no usa
`DATABASE` ni `SQL_*`. La misma API autenticada de CuotaFácil atiende:

- `accounts.list`, `accounts.resolve`, `accounts.create`, `accounts.status`, `accounts.delete`.
- `messages.save`: guarda en el CRM un mensaje ya aceptado por WhatsApp.
- `claim` y `ack`: consumo y confirmación de la cola.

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

Para desplegar, actualizar primero PHP y ejecutar
`php scripts/notificaciones_cola.php migrar`. Después desplegar Node con `npm ci`.
Retirar las variables `SQL_*` del egg o permitir dejarlas vacías. Al reiniciar desde
CuotaFácil se vacían las credenciales heredadas y se configura el token. Se conserva
la conexión SQL del servidor PHP; sólo PHP accede a la base.

## Manejo de sesiones perdidas

Cuando WhatsApp devuelve `loggedOut` (por ejemplo `401`), el servicio ahora:

- marca estado `session_lost`
- elimina solo los archivos JSON de autenticacion de esa cuenta; conserva subcarpetas de otras cuentas
- reintenta iniciar para generar un nuevo QR
- conserva las sesiones que WhatsApp acepta como validas

Estados SSE relevantes en `GET /qr`:

- `connected`
- `qr`
- `disconnected`
- `reconnecting` (incluye `attempt` y `delayMs`)
- `session_lost` (incluye `requiresQr: true` mientras se reinicia la cuenta)

Variables opcionales:

- `WA_SESSION_PATH` (default `./sessions`)
- `WA_MULTI_SESSION_ROOT` (default `./sessions`)
- `WA_RECONNECT_DELAY_MS` (default `5000`)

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
