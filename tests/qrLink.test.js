import test from 'node:test';
import assert from 'node:assert/strict';
import {createQrLinkHandler} from '../services/qr_link.js';
const drain=()=>new Promise(resolve=>setImmediate(resolve));
test('enlace inicia QR solo sin operador, sin esperar inicialización y sin duplicar',async()=>{
  let finish;const calls=[];let state={connected:false,qr:null};
  const handler=createQrLinkHandler({resolveAccountKey:async key=>calls.push(key.account_key),initWhatsApp:()=>new Promise(resolve=>{finish=resolve;}),getLinkState:()=>state});
  const request=()=>{let data;handler({params:{accountKey:'sucursal-a'}},{json:value=>{data=value;}});return data;};
  assert.equal(request().status,'generating');await drain();assert.deepEqual(calls,['sucursal-a']);
  assert.equal(request().status,'generating');assert.equal(calls.length,1);
  finish();await drain();state={connected:false,qr:'qr-de-sucursal-a'};
  assert.equal(request().qr,'qr-de-sucursal-a');state={connected:true,qr:'viejo'};
  assert.deepEqual(request(),{ok:true,status:'connected',account_key:'sucursal-a'});
});
test('fallo de validación no inicializa ni reinicia cuenta',async()=>{
  let initialized=false;let errors=0;
  const handler=createQrLinkHandler({resolveAccountKey:async()=>{throw Error('missing');},initWhatsApp:()=>{initialized=true;},getLinkState:()=>({connected:false}),onError:()=>errors++});
  handler({params:{accountKey:'otra'}},{json(){}});await drain();
  assert.equal(initialized,false);assert.equal(errors,1);
});
