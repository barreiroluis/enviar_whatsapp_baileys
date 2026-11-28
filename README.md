# whatsapp-baileys

Servicio de WhatsApp con Baileys + API HTTP para envio de mensajes y recordatorios por cron.

## Requisitos

- Node.js 20.9+
- NPM
- (Opcional) MySQL si `DATABASE=mysql`

## Instalacion

```bash
npm install
cp .env.example .env
```

Configura tus variables en `.env`.

Define `TIME=America/Argentina/Buenos_Aires` en `.env` para que el cron y los
timestamps internos usen la hora correcta.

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
- `POST /run-cron-now`: ejecucion manual del cron

Compatibilidad:

- `GET /qr` sigue usando la cuenta `default`.
- `POST /send` sin `account_key` ni `id_sucursal` sigue usando la cuenta `default`.
- La cuenta `default` mantiene `WA_SESSION_PATH`, por lo que las sesiones actuales no se mueven.
- Las cuentas adicionales usan subcarpetas por `account_key`.

Recordatorios:

- El cron resuelve cuenta por `id_sucursal` cuando existe una cuenta activa asociada.
- Si la cuenta de la sucursal no esta conectada, intenta enviar por `default`.
- La auditoria guarda `account_key`, `id_sucursal` y `numero_emisor` cuando aplica.
- Si falla un envio, se libera `recordatorio_lock` para no dejar el credito trabado.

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

Si WhatsApp devuelve un ID de mensaje y luego falla el guardado del chat en
MySQL, la API conserva la respuesta exitosa y registra el fallo con ese ID.
El registro fallido no se reintenta automaticamente. Esta respuesta indica
aceptacion del envio, no confirmacion de entrega al destinatario.

`WA_INTERNAL_CRON_ENABLED=false` desactiva los dos cron internos (recordatorios
y reporte diario). El valor predeterminado es `true` para conservar el comportamiento
actual. La ejecucion manual por `/run-cron-now` sigue disponible. Desactivar los
cron internos cuando CuotaFacil sea quien programe todos esos avisos.

## Trazas repetidas de libsignal

Los mensajes `Failed to decrypt message with any known session...` y las
trazas `Session error:Error: Bad MAC Error: Bad MAC` emitidas por libsignal
se agrupan antes de formatear o escribir cada traza. Se emite un aviso inicial
y un resumen cada 60 segundos con actividad, tanto en consola como en los logs.
Los contadores corresponden a registros e intentos, no a mensajes unicos.
Los demas errores siguen visibles. No se modifican las claves, las sesiones,
los reintentos ni la verificacion criptografica. Esta medida limita el spam y
las escrituras de logs; no resuelve el fallo de descifrado subyacente.
