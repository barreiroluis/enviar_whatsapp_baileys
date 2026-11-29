import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createApiOutbox } from '../services/api_outbox.js';
import { persistAcceptedMessage } from '../utils/persistAcceptedMessage.js';

async function temp(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cf-api-outbox-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
const message={id_msg:'accepted-1',account_key:'default',message:'Mensaje ya aceptado por WhatsApp'};

test('conserva mensaje en disco si la API falla y lo sincroniza al reiniciar',async t=>{
  const directory=await temp(t);
  const first=createApiOutbox({directory,request:async()=>{throw new Error('API sin conexión');}});
  await first.publish('messages.save',message);
  await assert.rejects(first.flush(),/API sin conexión/);
  assert.equal((await fs.readdir(directory)).filter(f=>f.endsWith('.json')).length,1);
  const calls=[];
  const restarted=createApiOutbox({directory,request:async(action,data)=>calls.push({action,data})});
  await restarted.flush();
  assert.deepEqual(calls,[{action:'messages.save',data:message}]);
  assert.deepEqual(await fs.readdir(directory),[]);
});

test('fallo al registrar un mensaje aceptado no invita a reenviar WhatsApp',async t=>{
  const directory=await temp(t);let sends=1; const errors=[];
  const outbox=createApiOutbox({directory,request:async()=>{throw new Error('HTTP 503');}});
  await persistAcceptedMessage({persist:()=>outbox.publish('messages.save',message),id_msg:message.id_msg,logError:(...args)=>errors.push(args)});
  await assert.rejects(outbox.flush(),/HTTP 503/);
  assert.equal(sends,1);assert.equal(errors.length,0);
  assert.equal((await fs.readdir(directory)).filter(f=>f.endsWith('.json')).length,1);
});

test('dos sincronizaciones concurrentes no publican el mismo evento dos veces',async t=>{
  const directory=await temp(t);let online=false,calls=0;
  const outbox=createApiOutbox({directory,request:async()=>{if(!online)throw new Error('offline');calls++;}});
  await outbox.publish('accounts.status',{account_key:'default',estado:'conectada'});
  await assert.rejects(outbox.flush());
  online=true;
  await Promise.all([outbox.flush(),outbox.flush()]);
  assert.equal(calls,1);
});

test('los estados de cuentas también sobreviven a una caída de API',async t=>{
  const directory=await temp(t);const event={account_key:'centro',estado:'desconectada',observado_at:'2026-11-28T15:00:00.000Z'};
  const first=createApiOutbox({directory,request:async()=>{throw new Error('offline');}});
  await first.publish('accounts.status',event);
  await assert.rejects(first.flush());
  const second=createApiOutbox({directory,request:async(action,data)=>{assert.equal(action,'accounts.status');assert.deepEqual(data,event);}});
  await second.flush();
  assert.deepEqual(await fs.readdir(directory),[]);
});

test('413 conserva el adjunto íntegro, no bloquea otros eventos y espera cinco minutos incluso tras reiniciar',async t=>{
 const directory=await temp(t);let time=1000000;const calls=[],warnings=[];
 const payload={id_msg:'inbound-large',media:{base64:'a'.repeat(1024)}};
 const first=createApiOutbox({directory,now:()=>time,onDeferred:event=>warnings.push(event),request:async(action)=>{calls.push(action);if(action==='messages.receive')throw Object.assign(new Error('HTTP 413'),{status:413});}});
 await first.publish('messages.receive',payload);await first.publish('accounts.status',{estado:'conectada'});
 await first.flush();assert.ok(calls.includes('accounts.status'));assert.equal(warnings.length,1);
 const deferred=await fs.readdir(path.join(directory,'deferred'));assert.equal(deferred.length,1);
 const saved=JSON.parse(await fs.readFile(path.join(directory,'deferred',deferred[0]),'utf8'));assert.deepEqual(saved.data,payload);
 const delivered=[];const restarted=createApiOutbox({directory,now:()=>time,request:async(action,data)=>delivered.push({action,data})});
 await restarted.flush();assert.equal(delivered.length,0);
 time+=300001;await restarted.flush();assert.deepEqual(delivered,[{action:'messages.receive',data:payload}]);
 assert.deepEqual(await fs.readdir(path.join(directory,'deferred')),[]);
});
