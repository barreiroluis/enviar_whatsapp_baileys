import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const server=await readFile(new URL('../server.js',import.meta.url),'utf8');
const code=server.slice(server.indexOf('const sendWithApi ='),server.indexOf('/* 📤 Endpoint */'));
function fixture(connected){
 let resolves=0,sends=0;const deps={cleanNumber:()=> '5493804000000@s.whatsapp.net',listWhatsAppRuntimeAccounts:()=>[{connected}],resolveAccountKey:async()=>{resolves++;return 'default';},initWhatsApp:async()=>{},isWhatsAppReady:()=>true,enviar_mensaje:async()=>{sends++;return {id_msg:'id',msg:'ok'};},logError:()=>{}};
 const handle=new Function('deps',`const {${Object.keys(deps).join(',')}}=deps;${code};return sendWithApi;`)(deps);
 const res={locals:{},status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}};
 return {handle,res,counts:()=>({resolves,sends})};
}
test('sin cuentas conectadas rechaza sin consultar CuotaFácil y registra origen',async()=>{
 const f=fixture(false);await f.handle({body:{to:'5493804000000',message:'recibo',source:'pago_cuota',id_sucursal:2}},f.res);
 assert.equal(f.res.statusCode,503);assert.deepEqual(f.counts(),{resolves:0,sends:0});assert.equal(f.res.locals.api_result.source,'pago_cuota');assert.equal(f.res.locals.api_result.reason,'no_connected_accounts');assert.equal(f.res.locals.api_result.id_sucursal,2);
});
test('con cuenta conectada conserva resolución autoritativa y envío',async()=>{
 const f=fixture(true);await f.handle({body:{to:'5493804000000',message:'recibo',source:'pago_cuota'}},f.res);
 assert.equal(f.res.statusCode,200);assert.deepEqual(f.counts(),{resolves:1,sends:1});
});
