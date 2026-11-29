// Sólo metadatos operativos: nunca tokens, cuerpos, teléfonos ni URLs privadas.
export function logApiActivity(event) {
  const outgoing=event.phase==='request';
  const icon=outgoing ? '⬆️' : '⬇️';
  const label=outgoing ? 'API SALIENTE → CuotaFácil' : 'API ENTRANTE ← CuotaFácil · respuesta';
  console.log(`${icon} ${event.phase==='error' ? '🔴 ' : ''}[${label}]`,{...event,timestamp:new Date().toISOString()});
}
