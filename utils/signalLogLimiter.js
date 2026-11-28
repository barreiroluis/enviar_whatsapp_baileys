// libsignal writes these directly to console.error, bypassing the Baileys logger.
// Count log records, not messages: one failed message can try several sessions.
export function createSignalLogLimiter(emit) {
  let failures = 0;
  let attempts = 0;
  let announced = false;

  function handle(args) {
    const first = args[0];
    const failed = first === "Failed to decrypt message with any known session...";
    const badMac = typeof first === "string" && /^Session error:\s*(?:Error:\s*)?Bad MAC(?: Error: Bad MAC)?$/.test(first) &&
      typeof args[1] === "string" && /[\\/]libsignal[\\/]src[\\/]session_cipher\.js/.test(args[1]);
    if (!failed && !badMac) return false;
    if (failed) failures += 1;
    if (badMac) attempts += 1;
    if (!announced) {
      announced = true;
      emit("[libsignal] Fallo de descifrado detectado. Se agrupan las trazas repetidas; resumen cada 60 segundos. No implica cierre de la cuenta.");
    }
    return true;
  }

  function flush() {
    if (!failures && !attempts) return;
    emit(`[libsignal] Últimos 60s: ${failures} registros de descifrado fallido; ${attempts} intentos con Bad MAC. El problema de descifrado continúa pendiente de diagnóstico.`);
    failures = 0;
    attempts = 0;
  }

  return { handle, flush };
}
