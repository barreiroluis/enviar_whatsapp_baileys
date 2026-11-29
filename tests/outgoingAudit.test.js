import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {persistAcceptedMessage} from '../utils/persistAcceptedMessage.js';
import {cleanNumber,jidToPhone,toCrmJid} from '../utils/cleanNumber.js';
test('envío real del servicio registra origen, adjunto y vínculo de cola sin otro despacho',async()=>{
 const source=(await readFile(new URL('../services/enviar_mensaje.js',import.meta.url),'utf8')).replace(/^import .*;\n/gm,'').replace('export async function','async function');
 const events=[],sent=[];
 const deps={persistAcceptedMessage,cleanNumber,jidToPhone,toCrmJid,
  getSock:()=>({user:{id:'5493804000001:2@s.whatsapp.net'},sendMessage:async(to,payload)=>{sent.push({to,payload});return {key:{id:'provider-accepted'}};}}),
  isWhatsAppReady:()=>true,getApiOutbox:()=>({publish:async(action,data)=>events.push({action,data})}),
  getCurrentDateTime:()=>'',getCurrentDateTimeUtc:()=> '2026-11-28 20:00:00',resolveAppTimeZone:()=> 'UTC',
  resolveMediaFromUrl:async()=>({mediaType:'image',mimetype:'image/png',fileName:'recibo.png'}),logError:()=>{},console:{log(){}},
 };
 const names=Object.keys(deps).join(',');const send=new Function('deps',`const {${names}}=deps;${source};return enviar_mensaje;`)(deps);
 await send({to:'5493804000000',message:'Recibo',adjunto:'https://example.com/recibo.png',source:'pago_cuota',id_notificacion:42,expires_at:Date.now()+60000});
 assert.equal(sent.length,1);assert.equal(events.length,1);assert.equal(events[0].action,'messages.save');
 assert.equal(events[0].data.source,'pago_cuota');assert.equal(events[0].data.tipo,'image');assert.equal(events[0].data.id_notificacion,42);assert.equal(events[0].data.from,'5493804000001@c.us');
});
