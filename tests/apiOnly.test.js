import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { createQueueClient } from '../services/notification_queue.js';

test('cliente de inventario usa la API autenticada y fija la empresa',async()=>{
  let body;
  const request=createQueueClient({url:'https://example.com/api',token:'c'.repeat(64),empresa:5,fetchImpl:async(url,init)=>{
    body=JSON.parse(init.body);assert.equal(init.headers.Authorization,`Bearer ${'c'.repeat(64)}`);
    return {ok:true,json:async()=>({ok:true,accounts:[{account_key:'default'}]})};
  }});
  const response=await request('accounts.list',{id_empresa:999});
  assert.equal(body.id_empresa,5);assert.equal(body.action,'accounts.list');assert.equal(response.accounts[0].account_key,'default');
});

test('no se distribuye un driver MySQL ni configuración SQL para Node',async()=>{
  const pkg=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
  const example=await readFile(new URL('../.env.example',import.meta.url),'utf8');
  assert.equal(pkg.dependencies.mysql,undefined);assert.equal(pkg.dependencies.mysql2,undefined);
  assert.doesNotMatch(example,/^SQL_(HOST|USER|PASS|DATABASE)=/m);
});

test('health y cuentas funcionan por HTTP sin credenciales SQL ni conexión MySQL',async t=>{
  const calls=[];
  const api=http.createServer(async(req,res)=>{
    let raw='';for await(const chunk of req)raw+=chunk;
    const data=JSON.parse(raw);calls.push(data);
    assert.equal(req.headers.authorization,`Bearer ${'d'.repeat(64)}`);
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify({ok:true,accounts:[{id:1,id_empresa:5,account_key:'default',nombre:'Principal',es_default:1,estado:'pendiente_qr'}]}));
  });
  await new Promise(resolve=>api.listen(0,'127.0.0.1',resolve));
  t.after(()=>{api.closeAllConnections();api.close();});
  process.env.CF_QUEUE_URL=`http://127.0.0.1:${api.address().port}/api`;
  process.env.CF_QUEUE_TOKEN='d'.repeat(64);process.env.ID_EMPRESA='5';
  for(const key of ['SQL_HOST','SQL_USER','SQL_PASS','SQL_DATABASE','DATABASE'])delete process.env[key];
  const {default:app}=await import('../server.js');
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>{server.closeAllConnections();server.close();});
  const base=`http://127.0.0.1:${server.address().port}`;
  const health=await (await fetch(base+'/health')).json();
  assert.equal(health.database_connection,false);assert.equal(health.notification_mode,'cuotafacil-api');
  const accounts=await (await fetch(base+'/accounts')).json();
  assert.equal(accounts.accounts[0].nombre,'Principal');
  assert.equal(calls.length,2);assert.ok(calls.every(c=>c.action==='accounts.list' && c.id_empresa===5));
});
