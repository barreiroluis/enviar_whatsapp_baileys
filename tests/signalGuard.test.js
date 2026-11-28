import test from 'node:test';
import assert from 'node:assert/strict';
import * as libsignal from 'libsignal';
import {observeSignalFailures} from '../services/signal_guard.js';
test('observa sólo Bad MAC final y conserva argumentos, resultado y error original',async()=>{
 let failures=0;const bad=new Error('Bad MAC'),other=new Error('No session');
 const repo={async decryptMessage(value){if(value==='bad')throw bad;if(value==='other')throw other;return value;},async decryptGroupMessage(){throw bad;}};
 assert.equal(observeSignalFailures(repo,()=>failures++),repo);
 const data=Buffer.from('ciphertext');assert.equal(await repo.decryptMessage(data),data);
 await assert.rejects(repo.decryptMessage('bad'),e=>e===bad);
 await assert.rejects(repo.decryptMessage('other'),e=>e===other);
 await assert.rejects(repo.decryptGroupMessage(),e=>e===bad);
 assert.equal(failures,2);
});

test('reconoce el error final real de libsignal tras agotar sesiones con Bad MAC',async()=>{
 const cipher=new libsignal.SessionCipher({},new libsignal.ProtocolAddress('12345678',1));
 cipher.doDecryptWhisperMessage=async()=>{throw new Error('Bad MAC');};
 let failures=0;const repo=observeSignalFailures({decryptMessage:()=>cipher.decryptWithSessions(Buffer.alloc(1),[{}])},()=>failures++);
 const original=console.error;console.error=()=>{};
 try {await assert.rejects(repo.decryptMessage(),/No matching sessions found for message/);}finally {console.error=original;}
 assert.equal(failures,1);
});
