// A persistence failure after WhatsApp acceptance must not invite a resend.
export async function persistAcceptedMessage({ persist, id_msg, account_key, source, logError }) {
  try {
    await persist();
  } catch (error) {
    if (!id_msg) throw error;
    logError("WhatsApp aceptó el mensaje, pero falló el registro del chat", error, {
      account_key, id_msg, source,
    });
  }
}
