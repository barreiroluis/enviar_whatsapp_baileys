import { persistAcceptedMessage } from "../utils/persistAcceptedMessage.js";
import { getSock, isWhatsAppReady } from "../whatsapp.js";
import { getApiOutbox } from "./api_outbox.js";
import { cleanNumber, jidToPhone, toCrmJid } from "../utils/cleanNumber.js";
import { getCurrentDateTime, getCurrentDateTimeUtc } from "../utils/date.js";
import { resolveMediaFromUrl } from "../utils/media.js";
import { logError } from "../utils/logger.js";
import { resolveAppTimeZone } from "../utils/timezone.js";

export async function enviar_mensaje({
  to,
  message,
  adjunto = null,
  adjunto_tipo = null,
  adjunto_mimetype = null,
  adjunto_nombre = null,
  id_operador = 0, // cron = 0
  source = "system",
  id_notificacion = null,
  expires_at = null,
  account_key = "default",
}) {
  // CONTRATO docs/contrato-envios-whatsapp.md: sólo el consumidor autorizado.
  if(!Number.isSafeInteger(id_notificacion) || id_notificacion<1 || !Number.isFinite(expires_at))throw new Error('Envío fuera del contrato de cola');
  const sock = getSock(account_key);

  if (!isWhatsAppReady(account_key)) {
    const error = new Error(`WhatsApp no conectado (${account_key})`);
    error.code = "WHATSAPP_DISCONNECTED";
    throw error;
  }

  if (!to || !message) {
    throw new Error("Parámetros inválidos");
  }

  // 👈 cleanNumber YA devuelve JID
  const fromJid = cleanNumber(sock.user.id);
  const toJid = cleanNumber(to);

  if (!fromJid || !toJid) {
    throw new Error("Número inválido");
  }

  const fromPhone = jidToPhone(fromJid);
  const toPhone = jidToPhone(toJid);

  if (!fromPhone || !toPhone) {
    throw new Error("Número inválido");
  }

  const fromCrmContact = toCrmJid(fromJid);
  const toCrmContact = toCrmJid(toJid);

  if (!fromCrmContact || !toCrmContact) {
    throw new Error("Número inválido");
  }

  // 📎 Media (pendiente)
  let sentMessage;
  let sentMessageType="text";
  let sentMessageText = message.trim();

  const checkExpiry=()=>{if(expires_at!==null && (!Number.isFinite(expires_at) || Date.now()>=expires_at))throw new Error('Notificación vencida: no se envía');};
  checkExpiry();

  // 📎 CON ADJUNTO (URL)
  if (adjunto) {
    const { mediaType, mimetype, fileName } = await resolveMediaFromUrl(adjunto, {
      mediaType: adjunto_tipo,
      mimetype: adjunto_mimetype,
      fileName: adjunto_nombre,
    });

    if (!mediaType) {
      throw new Error("Tipo de adjunto no soportado");
    }

    sentMessageType=mediaType;
    const payload = {
      [mediaType]: { url: adjunto },
      fileName: mediaType === "document" ? fileName : undefined,
      mimetype: mimetype || undefined,
      caption: message?.trim() || undefined,
    };

    checkExpiry();
    sentMessage = await sock.sendMessage(toJid, payload);
  } else {
    // 📩 SOLO TEXTO
    checkExpiry();
    sentMessage = await sock.sendMessage(toJid, {
      text: sentMessageText,
    });
  }

  const id_msg = sentMessage?.key?.id || null;

  console.log("📤 Mensaje enviado", {
    source,
    account_key,
    to: toCrmContact,
    id_msg,
    adjunto: Boolean(adjunto),
    message: sentMessageText,
    timestamp: getCurrentDateTime(),
    timezone: resolveAppTimeZone(),
  });

  // Persistir el evento antes de confirmarlo. La caída de la API no reenvía WhatsApp.
  await persistAcceptedMessage({
    id_msg,account_key,source,logError,
    persist:()=>{
      if (!id_msg) throw new Error('WhatsApp no devolvió un ID de mensaje');
      return getApiOutbox().publish('messages.save',{
      from:fromCrmContact,to:toCrmContact,message:sentMessageText,adjunto:adjunto || null,
      id_msg,account_key,source,tipo:sentMessageType,id_notificacion,fecha_reg:getCurrentDateTimeUtc(),
    });
    },
  });

  return {
    msg: "Whatsapp Enviado",
    id_msg,
    account_key,
    numero_emisor: fromPhone,
  };
}
