// Sólo metadatos operativos: nunca tokens, cuerpos, teléfonos ni URLs privadas.
export function logApiActivity(event) {
  const icon=event.phase==='error' ? '🔴' : event.phase==='request' ? '➡️' : '⬅️';
  console.log(`${icon} [API SALIENTE CuotaFácil]`,{...event,timestamp:new Date().toISOString()});
}
