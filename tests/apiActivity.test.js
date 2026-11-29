import test from 'node:test';
import assert from 'node:assert/strict';
import {createQueueClient} from '../services/notification_queue.js';
test('actividad distingue consulta vacía, trabajo y ACK sin exponer secretos ni mensajes',async()=>{
 const events=[];let result={ok:true,job:null};
 const request=createQueueClient({url:'https://example.test/api',token:'a'.repeat(64),empresa:9,onActivity:e=>events.push(e),fetchImpl:async()=>({ok:true,status:200,json:async()=>result})});
 await request('claim');assert.equal(events.at(-1).pending_job,false);
 result={ok:true,job:{id:17,account_key:'default',message:'PRIVATE MESSAGE',to:'PRIVATE PHONE',lease_token:'PRIVATE LEASE'}};
 await request('claim');assert.equal(events.at(-1).id_notificacion,17);
 await request('ack',{id:17,status:'sent',lease_token:'PRIVATE LEASE'});assert.equal(events.at(-1).result,'sent');
 assert.ok(!JSON.stringify(events).includes('PRIVATE'));assert.ok(!JSON.stringify(events).includes('a'.repeat(64)));
});
test('error HTTP no JSON registra estado sin ocultar el fallo ni incluir HTML',async()=>{
 const events=[];const request=createQueueClient({url:'https://example.test/api',token:'a'.repeat(64),empresa:9,onActivity:e=>events.push(e),fetchImpl:async()=>({ok:false,status:502,json:async()=>{throw new Error('PRIVATE HTML');}})});
 await assert.rejects(request('claim'),/HTTP 502/);
 assert.equal(events.at(-1).phase,'error');assert.equal(events.at(-1).http_status,502);assert.ok(!JSON.stringify(events).includes('PRIVATE'));
});
import {logApiActivity} from '../services/api_activity.js';
test('consola agrupa solicitud y respuesta en un solo registro',()=>{
 const lines=[];const original=console.log;console.log=(...args)=>lines.push(args);
 try{
  logApiActivity({phase:'request',action:'claim',id_empresa:9});
  assert.equal(lines.length,0);
  logApiActivity({phase:'response',action:'claim',id_empresa:9,http_status:200,duration_ms:50,pending_job:false});
  assert.equal(lines.length,1);assert.equal(lines[0].length,1);
  assert.match(lines[0][0],/^📡/);assert.ok(!lines[0][0].includes('🟢'));
  assert.match(lines[0][0],/⬆️ solicitud \/ ⬇️ respuesta/);assert.match(lines[0][0],/"duration_ms":50/);
  logApiActivity({phase:'error',action:'claim',id_empresa:9,http_status:502,duration_ms:100});
  assert.equal(lines.length,2);assert.match(lines[1][0],/🔴/);
 }finally{console.log=original;}
});
test('413 HTML o JSON conserva el estado y describe tamaño excesivo',async()=>{
 for(const json of [async()=>{throw new Error('HTML');},async()=>({ok:false,error:'BODY_TOO_LARGE'})]){
  const request=createQueueClient({url:'https://example.test/api',token:'a'.repeat(64),empresa:8,fetchImpl:async()=>({ok:false,status:413,json})});
  await assert.rejects(request('messages.receive'),error=>error.status===413 && error.code==='CF_API_TOO_LARGE');
 }
});
