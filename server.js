import { cuotafacilRequest } from './services/cuotafacil_api.js';
import express from "express";
import { getApiConfig } from "./config/runtime.js";
import {
  addQRClient,
  disconnectWhatsAppAccount,
  getDefaultAccountKey,
  getSock,
  isWhatsAppReady,
  getWhatsAppAccountStatus,
  getWhatsAppLinkState,
  initWhatsApp,
  listWhatsAppRuntimeAccounts,
} from "./whatsapp.js";
import { processNotificationQueue, queueConfigured } from "./services/queue_runtime.js";
import { logError } from "./utils/logger.js";
import { cleanNumber } from "./utils/cleanNumber.js";
import { getCurrentDateTime } from "./utils/date.js";
import { getNotificationAccounts, resolveAccountKey, createNotificationAccount, deleteNotificationAccount } from "./services/notification_accounts.js";

import {createQrLinkHandler} from './services/qr_link.js';

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: true })); // 👈 CLAVE

// 📂 Archivos estáticos (QR UI)
app.use(express.static("public"));

// 📋 Logger de todas las peticiones API
app.use((req, res, next) => {
  const started=Date.now();let logged=false;
  const record=aborted=>{
    if(logged)return;logged=true;
    console.log(`${aborted || res.statusCode>=400 ? '🔴' : '📥'} [API ⬇️ solicitud / ⬆️ respuesta] ${JSON.stringify({method:req.method,path:req.path,http_status:aborted ? null : res.statusCode,duration_ms:Date.now()-started,...(aborted ? {aborted:true} : {}),...res.locals.api_result,timestamp:getCurrentDateTime()})}`);
  };
  res.once('finish',()=>record(false));
  res.once('close',()=>record(!res.writableFinished));
  next();
});

const getEmpresa = () => getApiConfig().empresa;

function normalizeAccountKey(value = "default") {
  const safe = String(value || "default")
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, "_")
    .slice(0, 80);
  return safe || "default";
}

function publicAccountPayload(row) {
  const status = getWhatsAppAccountStatus(row.account_key || "default");
  return {
    id: Number(row.id || 0) || null,
    id_empresa: Number(row.id_empresa || getEmpresa()) || getEmpresa() || null,
    id_sucursal:
      row.id_sucursal == null ? null : Number(row.id_sucursal || 0) || null,
    nombre: row.nombre || "",
    numero: row.numero || "",
    account_key: normalizeAccountKey(row.account_key || "default"),
    es_default: Number(row.es_default || 0) === 1,
    estado: row.estado || status.status,
    runtime: status,
    runtime_error: row.runtime_error || null,
    runtime_reconnect_at: row.runtime_reconnect_at || null,
    fecha_baja: row.fecha_baja || null,
    created_at: row.created_at || null,
    updated_at: row.updated_at || null,
  };
}

app.get("/health", async (req, res) => {
  try {
    let accounts = [];
    let apiAvailable = false;
    try {
      accounts = await getNotificationAccounts();
      apiAvailable = true;
    } catch (err) {
      logError("⚠️ No se pudo cargar cuentas para /health", err);
    }
    res.json({
      ok: true,
      id_empresa: getEmpresa() || null,
      notification_mode: "cuotafacil-api",
      database_connection: false,
      api_config_source: getApiConfig().source,
      queue_configured: queueConfigured(),
      api_available: apiAvailable,
      default_account: getWhatsAppAccountStatus(getDefaultAccountKey()),
      accounts: accounts.map(publicAccountPayload),
      runtime: listWhatsAppRuntimeAccounts(),
      timestamp: getCurrentDateTime(),
    });
  } catch (err) {
    res.status(500).json({ ok: false, msg: err.message });
  }
});

/* 🔲 QR en tiempo real (SSE) */
app.get("/qr", async (req, res) => {
  try {
    await resolveAccountKey({account_key:getDefaultAccountKey()});
    await initWhatsApp(getDefaultAccountKey(),{manual:true});
  } catch (err) {
    logError("❌ Error inicializando cuenta default para QR", err, {
      accountKey: getDefaultAccountKey(),
    });
    return res.status(503).json({ok:false,msg:"No se pudo consultar la cuenta en CuotaFácil"});
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  res.flushHeaders();

  const ip = req.headers["x-forwarded-for"] || req.socket.remoteAddress;
  console.log(`[SSE] cliente conectado — ip:${ip} — ${getCurrentDateTime()}`);
  res.write(`data: ${JSON.stringify({ status: "listening" })}\n\n`);
  console.log(`[SSE] → {status:"listening"}`);

  const _write = res.write.bind(res);
  res.write = (chunk) => {
    try {
      const raw = chunk.toString().replace(/^data: /, "").trim();
      const parsed = JSON.parse(raw);
      console.log(`[SSE] → ${JSON.stringify({...parsed,...(parsed.qr ? {qr:"[omitido]"} : {})})}`);
    } catch {}
    return _write(chunk);
  };

  res.on("close", () => {
    console.log(`[SSE] cliente desconectado — ip:${ip}`);
  });

  addQRClient(res);
});

app.get("/accounts", async (req, res) => {
  try {
    const accounts = await getNotificationAccounts();
    res.json({
      ok: true,
      id_empresa: getEmpresa() || null,
      notification_mode: "cuotafacil-api",
      database_connection: false,
      queue_configured: queueConfigured(),
      accounts: accounts.map(publicAccountPayload),
      runtime: listWhatsAppRuntimeAccounts(),
    });
  } catch (err) {
    logError("❌ Error en /accounts", err);
    res.status(500).json({ ok: false, msg: err.message });
  }
});

app.post("/accounts", async (req, res) => {
  try {
    const requestedKey = normalizeAccountKey(req.body.account_key || "");
    const accountKey =
      requestedKey && requestedKey !== "default"
        ? requestedKey
        : `wa_${Date.now().toString(36)}`;
    const nombre =
      String(req.body.nombre || "").trim() ||
      `WhatsApp notificaciones ${accountKey}`;
    const idSucursal = Number(req.body.id_sucursal || 0) || null;

    await createNotificationAccount({account_key:accountKey,nombre,id_sucursal:idSucursal});
    await initWhatsApp(accountKey,{manual:true});

    res.status(201).json({
      ok: true,
      account_key: accountKey,
      msg: "Cuenta de notificaciones creada. Genere el QR para vincularla.",
      runtime: getWhatsAppAccountStatus(accountKey),
    });
  } catch (err) {
    logError("❌ Error creando cuenta WhatsApp notificación", err);
    res.status(500).json({ ok: false, msg: err.message });
  }
});

// Solo prepara la cuenta solicitada y devuelve su estado/QR, sin retener streams HTTP.
app.post("/accounts/:accountKey/link", createQrLinkHandler({
  resolveAccountKey,initWhatsApp,getLinkState:getWhatsAppLinkState,
  onError:(error,accountKey)=>logError("Error preparando QR de enlace",error,{accountKey}),
}));

app.get("/accounts/:accountKey/qr", async (req, res) => {
  const accountKey = normalizeAccountKey(req.params.accountKey);
  try {
    await resolveAccountKey({account_key:accountKey});
    await initWhatsApp(accountKey,{manual:true});
  } catch (err) {
    logError("❌ Error inicializando cuenta para QR", err, { accountKey });
    return res.status(503).json({ok:false,msg:"No se pudo consultar la cuenta en CuotaFácil"});
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  res.write(`data: ${JSON.stringify({ status: "listening", account_key: accountKey })}\n\n`);
  addQRClient(res, accountKey);
});

app.post("/accounts/:accountKey/disconnect", async (req, res) => {
  const accountKey = normalizeAccountKey(req.params.accountKey);

  try {
    await resolveAccountKey({account_key:accountKey});
    await disconnectWhatsAppAccount(accountKey);
    res.json({
      ok: true,
      account_key: accountKey,
      msg: "Sesión de WhatsApp cerrada. Genere un nuevo QR para volver a vincularla.",
      runtime: getWhatsAppAccountStatus(accountKey),
    });
  } catch (err) {
    logError("❌ Error cerrando sesión de cuenta WhatsApp notificación", err, {
      accountKey,
    });
    res.status(500).json({ ok: false, msg: err.message });
  }
});

app.delete("/accounts/:accountKey", async (req, res) => {
  const accountKey = normalizeAccountKey(req.params.accountKey);
  if (accountKey === getDefaultAccountKey()) {
    return res.status(422).json({
      ok: false,
      msg: "No se puede eliminar la cuenta default incluida.",
    });
  }

  try {
    await resolveAccountKey({account_key:accountKey});
    await disconnectWhatsAppAccount(accountKey);
    await deleteNotificationAccount(accountKey);
    res.json({ ok: true, msg: "Cuenta desvinculada y sesión eliminada." });
  } catch (err) {
    logError("❌ Error eliminando cuenta WhatsApp notificación", err, {
      accountKey,
    });
    res.status(500).json({ ok: false, msg: err.message });
  }
});

/* 📤 Handler de envío */
const sendWithApi = async (req, res) => {
  const {
    to,
    message,
    adjunto,
    adjunto_tipo,
    adjunto_mimetype,
    adjunto_nombre,
    account_key,
    id_sucursal,
    source="api-post",
  } = req.body;
  const respondSend = (status, payload) => {
    res.locals.api_result={...res.locals.api_result,ok:payload.ok,account_key:payload.account_key,id_msg:payload.id_msg};
    return res.status(status).json(payload);
  };

  try {
    if (typeof to !== "string" || typeof message !== "string" || !to || !message) {
      return respondSend(400, {
        ok: false,
        msg: "Faltan parámetros",
      });
    }

    const cleanMessage = message.trim();

    if (!cleanMessage) {
      return respondSend(400, {
        ok: false,
        msg: "Mensaje vacío",
      });
    }

    if (message.length > 4000) {
      return respondSend(400, {
        ok: false,
        msg: "Mensaje demasiado largo",
      });
    }

    const toJid = cleanNumber(to);

    if (!toJid) {
      return respondSend(400, {
        ok: false,
        msg: "Número inválido",
      });
    }

    if(typeof source!=="string" || !source || source.length>80 || /[^a-zA-Z0-9_-]/.test(source))return respondSend(400,{ok:false,msg:"Origen de mensaje inválido"});
    res.locals.api_result={source,...(typeof account_key==='string' && /^[a-zA-Z0-9_-]{1,80}$/.test(account_key) ? {requested_account:account_key} : {}),...(Number.isSafeInteger(Number(id_sucursal)) && Number(id_sucursal)>0 ? {id_sucursal:Number(id_sucursal)} : {})};
    // CONTRATO: /send nunca envía fuera de la cola ni reintenta resultados inciertos.
    // Clientes externos deben conservar la misma clave para el mismo evento.
    const idempotency_key=req.get('Idempotency-Key') || req.body.idempotency_key;
    if(typeof idempotency_key!=='string' || !idempotency_key.trim() || idempotency_key.length>160)return respondSend(400,{ok:false,msg:'Se requiere Idempotency-Key estable por operación.'});
    const queued=await cuotafacilRequest('enqueue',{to:toJid,message:cleanMessage,adjunto,adjunto_tipo,adjunto_mimetype,adjunto_nombre,account_key,id_sucursal,source,idempotency_key});
    res.locals.api_result.id_notificacion=queued.id_notificacion;
    if(queued.estado==='enviado')return respondSend(200,{ok:true,msg:'WhatsApp ya enviado',id_msg:queued.id_msg,id_notificacion:queued.id_notificacion});
    if(!queued.queued)return respondSend(409,{ok:false,msg:'Resultado cerrado o incierto. Revisión manual requerida.',id_notificacion:queued.id_notificacion});
    // El despertar no cambia la aceptación durable. Un fallo no invita a reenviar.
    const run=await processNotificationQueue({id:queued.id_notificacion}).catch(error=>{logError('Envío guardado; despacho inmediato pendiente',error);return {};});
    const result=run.results?.find(result=>result.id===queued.id_notificacion);
    if(['uncertain','failed'].includes(result?.status))return respondSend(409,{ok:false,uncertain:result.status==='uncertain',msg:'Resultado incierto o fallido. No se reenviará automáticamente.',id_notificacion:queued.id_notificacion});
    if(result?.status==='sent')return respondSend(200,{ok:true,msg:'Whatsapp Enviado',id_msg:result.id_msg,account_key:result.account_key,id_notificacion:queued.id_notificacion});
    return respondSend(202,{ok:true,queued:true,msg:'Guardado en cola. No confirma envío; vigencia máxima 12 horas.',id_notificacion:queued.id_notificacion});

  } catch (error) {
    logError("❌ Error en /send", error, { to });
    return respondSend(500, {
      ok: false,
      msg: error.message,
    });
  }
};

/* 📤 Endpoint */
app.post("/send", sendWithApi);

// Compatibilidad del botón existente: despacha la cola, nunca calcula deuda.
app.post("/run-cron-now", async (req, res) => {
  if (!queueConfigured()) return res.status(503).json({ ok:false, msg:"Cola CuotaFácil sin configurar" });
  try {
    const target=Number(req.body.id_notificacion);
    const result = await processNotificationQueue(Number.isSafeInteger(target) && target>0 ? {id:target} : {});
    res.json({ ok:true, msg:"Cola CuotaFácil procesada", ...result });
  } catch (error) {
    logError("Error procesando cola",error);
    res.status(503).json({ ok:false, msg:"No se pudo procesar la cola" });
  }
});

export default app;
