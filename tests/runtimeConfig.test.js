import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { promises as fs } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { API_DEFAULTS,getApiConfig } from '../config/runtime.js';
import { clearAuthFiles } from '../utils/sessionFiles.js';

async function fixture(t) {
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'cf-runtime-config-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const file=path.join(dir,'sessions/.cuotafacil/api.json');
  await fs.mkdir(path.dirname(file),{recursive:true});
  return {dir,file};
}
const privateConfig={version:1,id_empresa:42,url:API_DEFAULTS.url,token:'e'.repeat(64)};

test('usa valores públicos del repositorio sin variables nuevas del egg',async t=>{
  const {file}=await fixture(t);
  await fs.writeFile(file,JSON.stringify(privateConfig));
  const cfg=getApiConfig({CF_RUNTIME_CONFIG_PATH:file});
  assert.equal(cfg.empresa,42);assert.equal(cfg.token,privateConfig.token);
  assert.equal(cfg.url,API_DEFAULTS.url);assert.equal(cfg.ackDir,'./queue-acks');assert.equal(cfg.outboxDir,'./api-outbox');
  assert.equal(cfg.source,'private-file');
});

test('el archivo privado reemplaza token e identidad antiguos del entorno',async t=>{
  const {file}=await fixture(t);await fs.writeFile(file,JSON.stringify(privateConfig));
  const cfg=getApiConfig({CF_RUNTIME_CONFIG_PATH:file,ID_EMPRESA:'1',CF_QUEUE_TOKEN:'a'.repeat(64),CF_QUEUE_URL:'https://old.example/api'});
  assert.equal(cfg.empresa,42);assert.equal(cfg.token,privateConfig.token);assert.equal(cfg.url,privateConfig.url);
});

test('sin archivo conserva compatibilidad con configuración privada por entorno',async t=>{
  const {file}=await fixture(t);const cfg=getApiConfig({CF_RUNTIME_CONFIG_PATH:file,ID_EMPRESA:'7',CF_QUEUE_TOKEN:'a'.repeat(64)});
  assert.equal(cfg.token,'a'.repeat(64));assert.equal(cfg.empresa,7);assert.equal(cfg.url,API_DEFAULTS.url);
});

test('detecta un archivo entregado después de arrancar sin configurar',async t=>{
  const {file}=await fixture(t);const env={CF_RUNTIME_CONFIG_PATH:file};
  assert.equal(getApiConfig(env).token,'');
  await fs.writeFile(file,JSON.stringify(privateConfig));
  assert.equal(getApiConfig(env).token,privateConfig.token);
});

test('rechaza configuración malformada sin revelar el token',async t=>{
  const {file}=await fixture(t);await fs.writeFile(file,JSON.stringify({...privateConfig,id_empresa:-1}));
  assert.throws(()=>getApiConfig({CF_RUNTIME_CONFIG_PATH:file}),error=>!error.message.includes(privateConfig.token));
});

test('rechaza URL privada sin HTTPS',async t=>{
  const {file}=await fixture(t);await fs.writeFile(file,JSON.stringify({...privateConfig,url:'http://example.com/api'}));
  assert.throws(()=>getApiConfig({CF_RUNTIME_CONFIG_PATH:file}),/HTTPS/);
});

test('limpiar autenticación WhatsApp conserva el archivo privado',async t=>{
  const {dir,file}=await fixture(t);await fs.writeFile(file,JSON.stringify(privateConfig));
  await fs.writeFile(path.join(dir,'sessions/creds.json'),'{}');
  await clearAuthFiles(path.join(dir,'sessions'));
  assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),privateConfig);
});

test('git clean conserva la configuración privada ignorada',async t=>{
  const {dir,file}=await fixture(t);await fs.writeFile(file,JSON.stringify(privateConfig));
  await fs.writeFile(path.join(dir,'.gitignore'),'sessions/\n');
  execFileSync('git',['init','-q'],{cwd:dir});execFileSync('git',['add','.gitignore'],{cwd:dir});
  execFileSync('git',['clean','-fd'],{cwd:dir});
  assert.deepEqual(JSON.parse(await fs.readFile(file,'utf8')),privateConfig);
});
