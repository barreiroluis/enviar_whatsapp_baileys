// Un registro por solicitud completada; nunca tokens, cuerpos ni teléfonos.
export function logApiActivity(event) {
  if(event.phase==='request')return;
  const icon=event.phase==='error' ? '🔴' : '📡';
  console.log(`${icon} [API ⬆️ solicitud / ⬇️ respuesta CuotaFácil] ${JSON.stringify({...event,timestamp:new Date().toISOString()})}`);
}
