import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {Readable} from 'node:stream';
import {createWhatsAppRuntime} from '../services/whatsapp_runtime.js';
import {incomingMessage,unwrapMessage,collectMedia} from '../services/whatsapp_messages.js';
const drain=async()=>{for(let n=0;n<15;n++)await new Promise(resolve=>setImmediate(resolve));};
function fixture(extra={}) {
  const sockets=[],events=[],timers=[],cleared=[];let time=Date.parse('2026-11-28T15:00:00Z');
  const runtime=createWhatsAppRuntime({
    loadAuth:async()=>({state:{creds:{registered:true}},saveCreds:async()=>{}}),
    fetchVersion:async()=>({isLatest:true,version:[2,3,4]}),hasAuth:async()=>true,
    makeSocket:opts=>{const sock={opts,user:{id:'5493804000001:12@s.whatsapp.net'},ev:new EventEmitter(),ws:new EventEmitter(),end(){},sendMessageAck:async()=>{sock.acks=(sock.acks || 0)+1;}};sockets.push(sock);return sock;},
    clearAuth:async dir=>cleared.push(dir),downloadContent:async()=>Readable.from([Buffer.from('pdf')]),
    publish:async(action,data)=>events.push({action,data}),now:()=>time,random:()=>0.5,
    schedule:(fn,delay)=>{const t={fn,delay};timers.push(t);return t;},cancel:t=>{t.cancelled=true;},
    logger:{error(){},warn(){}},...extra,
  });
  const close=async(code,message='closed')=>{sockets.at(-1).ev.emit('connection.update',{connection:'close',lastDisconnect:{error:{message,output:{statusCode:code}}}});await drain();};
  const advance=async()=>{const t=timers.findLast(t=>!t.cancelled&&!t.fired);assert.ok(t);t.fired=true;time+=t.delay;t.fn();await drain();};
  return {runtime,sockets,events,timers,cleared,close,advance};
}
test('credenciales guardadas no autorizan envíos antes de open; init concurrente crea un socket',async()=>{
 const f=fixture();await Promise.all([f.runtime.initWhatsApp(),f.runtime.initWhatsApp()]);
 assert.equal(f.sockets.length,1);assert.equal(f.runtime.isWhatsAppReady(),false);
 f.sockets[0].ev.emit('connection.update',{connection:'open'});await drain();assert.equal(f.runtime.isWhatsAppReady(),true);
 await f.close(408);assert.equal(f.runtime.isWhatsAppReady(),false);
 await f.runtime.restoreAccounts([{account_key:'default'}]);assert.equal(f.sockets.length,1);
});
test('desvincular cancela una inicialización pendiente y no resucita la cuenta',async()=>{
 let release;const f=fixture({loadAuth:()=>new Promise(resolve=>{release=resolve;})});
 const init=f.runtime.initWhatsApp();await drain();const stop=f.runtime.disconnectWhatsAppAccount();
 release({state:{creds:{registered:true}},saveCreds:async()=>{}});await Promise.all([init,stop]);
 assert.equal(f.sockets.length,0);await f.runtime.initWhatsApp();assert.equal(f.sockets.length,0);assert.equal(f.cleared.length,1);
});
test('Stream Errored (ack) 500 reconecta repetidamente sin borrar sesión',async()=>{
 const f=fixture();await f.runtime.initWhatsApp();await f.close(500,'Stream Errored (ack)');await f.advance();
 await f.close(500,'Stream Errored (ack)');await f.advance();assert.equal(f.sockets.length,3);assert.equal(f.cleared.length,0);
 const old=f.sockets[0];old.ev.emit('connection.update',{connection:'open'});await drain();assert.equal(f.runtime.isWhatsAppReady(),false);
});
test('440 espera cinco minutos y la ventana de intentos sobrevive a opens breves',async()=>{
 const f=fixture({env:{WA_MAX_RECONNECT_ATTEMPTS:'2'}});await f.runtime.initWhatsApp();await f.close(440);
 assert.equal(f.timers.at(-1).delay,300000);
 await f.runtime.initWhatsApp('default',{manual:true});await f.runtime.restoreAccounts([{account_key:'default'}]);assert.equal(f.sockets.length,1);
 await f.advance();
 f.sockets.at(-1).ev.emit('connection.update',{connection:'open'});await drain();await f.close(408);await f.advance();
 f.sockets.at(-1).ev.emit('connection.update',{connection:'open'});await drain();await f.close(408);
 assert.equal(f.runtime.getWhatsAppAccountStatus().status,'reconnect_cooldown');assert.equal(f.timers.at(-1).delay,300000);
});
test('sesión inválida se conserva y sólo limpia al solicitar QR manualmente',async()=>{
 const f=fixture();await f.runtime.initWhatsApp();await f.close(401);assert.equal(f.runtime.getWhatsAppAccountStatus().status,'session_lost');
 await f.runtime.initWhatsApp();assert.equal(f.sockets.length,1);assert.equal(f.cleared.length,0);
 await f.runtime.initWhatsApp('default',{manual:true});assert.equal(f.cleared.length,1);assert.equal(f.sockets.length,2);
});
test('inventario restaura todas las cuentas registradas y no inicia QR automáticamente',async()=>{
 const f=fixture({hasAuth:async dir=>!dir.endsWith('nueva'),loadAuth:async dir=>({state:{creds:{registered:!dir.endsWith('incompleta')}},saveCreds:async()=>{}})});
 await f.runtime.restoreAccounts([{account_key:'default'},{account_key:'centro'},{account_key:'nueva'},{account_key:'incompleta'},{account_key:'baja',fecha_baja:'2026-01-01'}]);
 assert.equal(f.sockets.length,2);assert.equal(f.runtime.getWhatsAppAccountStatus('incompleta').status,'disconnected');
});
test('fallback de versión y tiempo límite permiten recuperar el arranque',async()=>{
 const f=fixture({fetchVersion:()=>new Promise(()=>{}),env:{WA_STARTUP_TIMEOUT_MS:'5'}});await f.runtime.initWhatsApp();
 assert.equal(f.sockets.length,1);assert.equal(f.sockets[0].opts.version.length,3);
 const g=fixture({loadAuth:()=>new Promise(()=>{}),env:{WA_STARTUP_TIMEOUT_MS:'5'}});
 await assert.rejects(g.runtime.initWhatsApp(),/agotada/);assert.equal(g.timers.length,1);
});
test('QR vencido espera intervención manual',async()=>{
 const f=fixture({hasAuth:async()=>false,loadAuth:async()=>({state:{creds:{registered:false}},saveCreds:async()=>{}})});
 await f.runtime.initWhatsApp('default',{manual:true});await f.close(408);assert.equal(f.runtime.getWhatsAppAccountStatus().status,'qr_expired');
 assert.equal(f.timers.length,0);await f.runtime.initWhatsApp('default',{manual:true});assert.equal(f.sockets.length,2);
});
test('procesa todo el lote, envoltorios, adjuntos y estados por API; descarta eventos de socket viejo',async()=>{
 const f=fixture();await f.runtime.initWhatsApp();const sock=f.sockets[0];
 const raw=(id,message)=>({key:{id,remoteJid:'5493804000000@s.whatsapp.net'},messageTimestamp:1795878000,message});
 sock.signalRepository={lidMapping:{getPNForLID:async()=> '5493804000000@s.whatsapp.net'}};
 sock.ev.emit('messages.upsert',{type:'notify',messages:[raw('a',{conversation:'Hola'}),raw('b',{ephemeralMessage:{message:{imageMessage:{caption:'Comprobante',mimetype:'image/png'}}}})]});
 sock.ev.emit('messages.update',[{key:{id:'out',fromMe:true},update:{status:4}}]);
 sock.ws.emit('CB:status',{attrs:{id:'packet',from:'server'}});await drain();
 const received=f.events.filter(e=>e.action==='messages.receive');assert.equal(received.length,2);assert.equal(received[1].data.media.base64,Buffer.from('pdf').toString('base64'));
 assert.equal(received[0].data.to,'5493804000001@c.us');assert.equal(f.events.filter(e=>e.action==='messages.status')[0].data.status,4);assert.equal(sock.acks,1);
 await f.close(500,'Stream Errored (ack)');await f.advance();const before=f.events.length;
 sock.ev.emit('messages.upsert',{type:'notify',messages:[raw('stale',{conversation:'x'})]});sock.ws.emit('CB:status',{attrs:{id:'stale',from:'server'}});await drain();assert.equal(f.events.length,before);assert.equal(sock.acks,1);
});
test('normalización omite grupos/protocolo y conserva Unicode sin cortar pares',async()=>{
 const raw={key:{id:'a',remoteJid:'5493804000000@s.whatsapp.net'},message:{conversation:'😀'.repeat(4001)}};
 assert.equal(Array.from(incomingMessage(raw,'5493804000001@s.whatsapp.net','default').payload.message).length,4000);
 assert.equal(incomingMessage({...raw,key:{id:'a',remoteJid:'123@g.us'}},'5493804000001@s.whatsapp.net','default'),null);
 assert.deepEqual(unwrapMessage({viewOnceMessageV2:{message:{conversation:'hola'}}}),{conversation:'hola'});
 await assert.rejects(collectMedia(Readable.from([Buffer.alloc(10)]),5),/límite/);
});

test('resuelve LID usando el almacén local de Baileys para asociar respuestas',async()=>{
 const f=fixture();await f.runtime.initWhatsApp();const sock=f.sockets[0];
 sock.signalRepository={lidMapping:{getPNForLID:async()=> '5493804000000@s.whatsapp.net'}};
 sock.ev.emit('messages.upsert',{type:'notify',messages:[{key:{id:'lid-in',remoteJid:'123456789012345678@lid'},message:{conversation:'Respuesta'}}]});
 await drain();const event=f.events.find(e=>e.action==='messages.receive');assert.equal(event.data.from,'5493804000000@c.us');assert.equal(event.data.chat_id,'123456789012345678@lid');
});

test('restaura sesión vinculada por QR con me.id aunque registered siga false',async()=>{
 const f=fixture({loadAuth:async()=>({state:{creds:{registered:false,me:{id:'5493804000001@s.whatsapp.net'}}},saveCreds:async()=>{}})});
 await f.runtime.restoreAccounts([{account_key:'default'}]);assert.equal(f.sockets.length,1);assert.equal(f.cleared.length,0);
 f.sockets[0].ev.emit('connection.update',{connection:'open'});await drain();assert.equal(f.runtime.isWhatsAppReady(),true);
 await f.close(408);assert.equal(f.runtime.getWhatsAppAccountStatus().status,'reconnecting');
});

test('el socket no instala pausa automática por fallos de descifrado',async()=>{
 const f=fixture();await f.runtime.initWhatsApp('default');await f.runtime.initWhatsApp('centro');
 for(const sock of f.sockets){assert.equal(sock.opts.onDecryptionFailure,undefined);sock.ev.emit('connection.update',{connection:'open'});}
 await drain();
 assert.equal(f.runtime.isWhatsAppReady('default'),true);assert.equal(f.runtime.isWhatsAppReady('centro'),true);
 assert.equal(f.timers.length,0);assert.equal(f.cleared.length,0);
});

test('consola informa conexión utilizable, reintento y sesión perdida sin duplicar open',async()=>{
 const logs=[];const logger=Object.fromEntries(['info','warn','error'].map(level=>[level,(message,data)=>logs.push({level,message,data})]));
 const f=fixture({logger});await f.runtime.initWhatsApp();
 assert.ok(logs.some(l=>l.message.startsWith('🟠') && l.data.account_key==='default'));
 assert.equal(logs.some(l=>l.message.startsWith('🟢')),false);
 const sock=f.sockets[0];sock.ev.emit('connection.update',{connection:'open'});await drain();
 sock.ev.emit('connection.update',{connection:'open'});await drain();
 assert.equal(logs.filter(l=>l.message.startsWith('🟢')).length,1);
 assert.equal(logs.find(l=>l.message.startsWith('🟢')).data.numero,'5493804000001');
 await f.close(408);assert.ok(logs.some(l=>l.message.includes('reconectando automáticamente')));
 await f.advance();await f.close(401);
 assert.ok(logs.some(l=>l.level==='error' && l.message.startsWith('🔴') && l.message.includes('QR')));
});
