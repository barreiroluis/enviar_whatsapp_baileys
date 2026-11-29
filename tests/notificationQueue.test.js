import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { createAckJournal, createNotificationWorker, createQueueClient } from '../services/notification_queue.js';

const job = { expires_at:'2099-01-01 00:00:00', id:1, lease_token:'a'.repeat(64), to:'5493804000000', message:'Saldo calculado por CuotaFácil: $12,34', account_key:'sucursal_1', fallback_account_key:'default' };
async function setup(t, options = {}) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(),'cf-queue-'));
  t.after(() => fs.rm(dir,{ recursive:true, force:true }));
  const journal = createAckJournal(dir);
  const acks = []; const sends = []; let remaining = [{ ...job }];
  const request = async (action,data) => {
    if (action === 'dispatch') return {authorized:true};
    if (action === 'claim') return { job:remaining.shift() || null };
    acks.push(data); return { ok:true };
  };
  const worker = createNotificationWorker({ request, journal, ready:async () => true, send:async payload => { sends.push(payload); return { id_msg:'wa-1',account_key:payload.account_key }; }, pause:async()=>{}, ...options });
  return { worker,journal,acks,sends,request,dir };
}

test('envía exactamente el texto y destinatario de CuotaFácil y confirma el ID', async t => {
  const ctx=await setup(t);
  assert.equal((await ctx.worker.run()).sent,1);
  assert.equal(ctx.sends[0].message,job.message);
  assert.equal(ctx.sends[0].to,job.to);
  assert.equal(ctx.acks[0].status,'sent');
  assert.equal(ctx.acks[0].id_msg,'wa-1');
  assert.equal((await ctx.journal.entries()).length,0);
});

test('una desconexión anterior al despacho permite reintento sin llamar a WhatsApp',async t => {
  const ctx=await setup(t,{ ready:async()=>false });
  await ctx.worker.run();
  assert.equal(ctx.sends.length,0);
  assert.equal(ctx.acks[0].status,'not_connected');
});

test('puede usar la cuenta default como fallback de transporte',async t => {
  const ctx=await setup(t,{ ready:async account=>account==='default' });
  await ctx.worker.run();
  assert.equal(ctx.sends[0].account_key,'default');
  assert.equal(ctx.acks[0].account_key,'default');
});

test('un error después del despacho es incierto y no invita a reenviar',async t => {
  const ctx=await setup(t,{ send:async()=>{throw new Error('Conexión cortada durante envío');} });
  await ctx.worker.run();
  assert.equal(ctx.acks[0].status,'uncertain');
});

test('desconexión después de autorizar queda incierta por contrato conservador',async t => {
  const ctx=await setup(t,{ send:async()=>{throw Object.assign(new Error('Desconectado'),{ code:'WHATSAPP_DISCONNECTED' });} });
  await ctx.worker.run();
  assert.equal(ctx.acks[0].status,'uncertain');
});

test('sin ID de WhatsApp se conserva resultado incierto',async t => {
  const ctx=await setup(t,{ send:async()=>({}) });
  await ctx.worker.run();
  assert.equal(ctx.acks[0].status,'uncertain');
});

test('un ACK perdido se recupera del disco al reiniciar, sin enviar otra vez',async t => {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cf-queue-restart-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  let sends=0; let claims=0; let acks=0;
  const first=createNotificationWorker({
    journal:createAckJournal(dir), ready:async()=>true,pause:async()=>{},
    send:async()=>{sends++; return {id_msg:'accepted'};},
    request:async action=>{ if(action==='dispatch')return {authorized:true};if(action==='claim'){claims++; return {job};} throw new Error('ACK perdido'); },
  });
  await assert.rejects(first.run(),/ACK perdido/);
  assert.equal((await createAckJournal(dir).entries()).length,1);
  const second=createNotificationWorker({
    journal:createAckJournal(dir), ready:async()=>true,pause:async()=>{},
    send:async()=>assert.fail('No reenviar después de reiniciar'),
    request:async(action,data)=>{
      if(action==='ack'){acks++; assert.equal(data.id_msg,'accepted'); return {ok:true};}
      return {job:null};
    },
  });
  await second.run();
  assert.equal(sends,1); assert.equal(claims,1); assert.equal(acks,1);
  assert.equal((await createAckJournal(dir).entries()).length,0);
});

test('corridas concurrentes del mismo proceso no consumen dos trabajos',async t=>{
  let unblock; const gate=new Promise(resolve=>{unblock=resolve;});
  const ctx=await setup(t,{ ready:async()=>{await gate;return true;} });
  const first=ctx.worker.run();
  assert.equal((await ctx.worker.run()).busy,true);
  unblock(); await first;
  assert.equal(ctx.sends.length,1);
});

test('rechaza trabajos malformados sin despacharlos',async t=>{
  const ctx=await setup(t,{ request:async()=>({job:{...job,lease_token:'invalid'}}) });
  await assert.rejects(ctx.worker.run(),/Trabajo de cola inválido/);
  assert.equal(ctx.sends.length,0);
});

test('cliente autentica por empresa, fija action y bloquea HTTP remoto y redirecciones',async()=>{
  assert.throws(()=>createQueueClient({ url:'http://example.com/api', token:'a'.repeat(64),empresa:1 }),/HTTPS/);
  let init;
  const request=createQueueClient({url:'https://example.com/api',token:'b'.repeat(64),empresa:2,fetchImpl:async(url,options)=>{init=options;return {ok:true,json:async()=>({ok:true,job:null})};}});
  await request('claim',{id_empresa:999,action:'ack'});
  assert.equal(init.headers.Authorization,`Bearer ${'b'.repeat(64)}`);
  assert.equal(init.redirect,'error');
  assert.deepEqual(JSON.parse(init.body),{id_empresa:2,action:'claim'});
});

test('errores del servidor impiden consumir nuevos trabajos',async()=>{
  const request=createQueueClient({url:'https://example.com/api',token:'b'.repeat(64),empresa:2,fetchImpl:async()=>({ok:false,status:401,json:async()=>({ok:false,error:'UNAUTHORIZED'})})});
  await assert.rejects(request('claim'),/401 UNAUTHORIZED/);
});


test('HTML durante reinicio informa HTTP y se recupera en la siguiente consulta',async()=>{
  let attempts=0;
  const request=createQueueClient({url:'https://example.com/api',token:'b'.repeat(64),empresa:2,fetchImpl:async()=>++attempts===1 ? new Response('<!DOCTYPE html><title>Servicio no disponible</title>',{status:502,headers:{'Content-Type':'text/html'}}) : Response.json({ok:true,job:null})});
  await assert.rejects(request('claim'),error=>error.code==='CF_API_NON_JSON' && error.status===502 && error.retryable && !error.message.includes('<!DOCTYPE'));
  assert.equal((await request('claim')).job,null);
});
test('HTML con HTTP 200 y JSON nulo también se rechazan sin aceptar el trabajo',async()=>{
  for(const response of [new Response('<!DOCTYPE html>',{status:200}),Response.json(null)]) {
    const request=createQueueClient({url:'https://example.com/api',token:'b'.repeat(64),empresa:2,fetchImpl:async()=>response});
    await assert.rejects(request('ack'),/HTTP 200/);
  }
});

test('sin cuentas conectadas confirma ACKs pendientes pero no reserva ni consume intentos',async t=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cf-queue-unlinked-'));t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const journal=createAckJournal(dir);await journal.put({id:1,lease_token:'a'.repeat(64),status:'sent',id_msg:'accepted-before-restart'});
 let claims=0,acks=0,connected=false;
 const worker=createNotificationWorker({journal,canClaim:async()=>connected,ready:async()=>false,send:async()=>assert.fail('No despachar sin vincular'),request:async action=>{if(action==='ack'){acks++;return {ok:true};}claims++;return {job:null};}});
 assert.equal((await worker.run()).waiting_connection,true);assert.equal(claims,0);assert.equal(acks,1);assert.equal((await journal.entries()).length,0);
 connected=true;await worker.run();assert.equal(claims,1);
});

test('dos consumidores que reciben el mismo trabajo sólo despachan una vez',async t=>{
 let authorized=false,sends=0,claims=0;
 const request=async action=>{
  if(action==='claim')return {job:claims++<2 ? {...job,adjunto:'https://example.test/recibo.jpg',source:'pago_cuota'} : null};
  if(action==='dispatch'){if(authorized)return {authorized:false};authorized=true;return {authorized:true};}
  return {ok:true};
 };
 const first=await setup(t,{request,send:async payload=>{sends++;assert.equal(payload.adjunto,'https://example.test/recibo.jpg');assert.equal(payload.source,'pago_cuota');return {id_msg:'one'};}});
 const second=await setup(t,{request,send:async()=>{sends++;return {id_msg:'two'};}});
 await Promise.all([first.worker.run({id:1}),second.worker.run({id:1})]);
 assert.equal(sends,1);
});
test('autorización perdida por timeout nunca llama a WhatsApp',async t=>{
 const ctx=await setup(t,{request:async action=>{if(action==='claim')return {job};if(action==='dispatch')throw new Error('Respuesta perdida');return {ok:true};}});
 await ctx.worker.run({id:1});assert.equal(ctx.sends.length,0);
});
test('pendiente de más de doce horas no se despacha ni solicita autorización',async t=>{
 let authorizations=0;
 const ctx=await setup(t,{request:async action=>{if(action==='claim')return {job:{...job,expires_at:'2020-01-01 00:00:00'}};if(action==='dispatch')authorizations++;return {ok:true};}});
 await ctx.worker.run({id:1});assert.equal(ctx.sends.length,0);assert.equal(authorizations,0);
});
