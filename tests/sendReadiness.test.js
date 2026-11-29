import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const server=await readFile(new URL('../server.js',import.meta.url),'utf8');
const code=server.slice(server.indexOf('const sendWithApi ='),server.indexOf('/* 📤 Endpoint */'));
function fixture(connected){
 let enqueues=0,runs=0;const deps={cleanNumber:()=> '5493804000000@s.whatsapp.net',
 cuotafacilRequest:async(action)=>{assert.equal(action,'enqueue');enqueues++;return {id_notificacion:42,estado:'pendiente',queued:true};},
 processNotificationQueue:async()=>{runs++;return {sent:0};},logError:()=>{}};
 const handle=new Function('deps',`const {${Object.keys(deps).join(',')}}=deps;${code};return sendWithApi;`)(deps);
 const res={locals:{},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};
 return {handle,res,counts:()=>({enqueues,runs})};
}
test('send conserva pendiente durable aunque no haya WhatsApp y no dice enviado',async()=>{
 const f=fixture(false);await f.handle({get:()=> 'cobro-42',body:{to:'5493804000000',message:'recibo',source:'pago_cuota',id_sucursal:2}},f.res);
 assert.equal(f.res.statusCode,202);assert.deepEqual(f.counts(),{enqueues:1,runs:1});assert.equal(f.res.body.queued,true);assert.equal(f.res.locals.api_result.source,'pago_cuota');
});
test('send rechaza clientes sin clave idempotente antes de encolar',async()=>{
 const f=fixture(true);await f.handle({get:()=>undefined,body:{to:'5493804000000',message:'recibo',source:'pago_cuota'}},f.res);
 assert.equal(f.res.statusCode,400);assert.deepEqual(f.counts(),{enqueues:0,runs:0});
});
