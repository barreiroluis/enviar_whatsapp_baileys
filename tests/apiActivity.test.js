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
