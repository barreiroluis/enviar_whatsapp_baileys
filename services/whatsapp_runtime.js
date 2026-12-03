import path from 'node:path';
import { incomingMessage,outgoingStatus,collectMedia } from './whatsapp_messages.js';

function bounded(promise,ms,message) {
  let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error(message)),ms);})]).finally(()=>clearTimeout(timer));
}
export function createWhatsAppRuntime({makeSocket,loadAuth,fetchVersion,clearAuth,hasAuth,downloadContent,publish,
  configured=()=>true,logger=console,env=process.env,now=()=>Date.now(),schedule=setTimeout,cancel=clearTimeout,random=Math.random}={}) {
  const sessions=new Map();let version=null,lastObserved=0;
  const positive=(key,fallback)=>Math.max(1,Number(env[key]) || fallback);
  const startupMs=positive('WA_STARTUP_TIMEOUT_MS',15000),conflictMs=positive('WA_CONFLICT_COOLDOWN_MS',300000);
  const maxMedia=5*1024*1024;
  const keyOf=value=>String(value || 'default').trim().replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,80) || 'default';
  function stateOf(key='default') {
    key=keyOf(key);
    if(!sessions.has(key)) sessions.set(key,{key,sessionPath:key==='default' ? env.WA_SESSION_PATH || './sessions' : path.join(env.WA_MULTI_SESSION_ROOT || env.WA_SESSION_ROOT || './sessions',key),
      sock:null,status:'disconnected',qr:null,epoch:0,generation:0,operation:Promise.resolve(),credentialWrite:Promise.resolve(),incoming:Promise.resolve(),timer:null,
      attempts:[],cooldownUntil:0,nextReconnectAt:null,blocked:false,requiresRelink:false,manualQr:false,clients:new Set(),lastDisconnect:null,lastConnectedAt:null,lastQrAt:null,lastMessageAt:null,lastOutgoingAt:null});
    return sessions.get(key);
  }
  const ready=key=>{const s=stateOf(key);return s.status==='connected' && Boolean(s.sock?.user);};
  const current=(s,sock,generation,epoch)=>s.sock===sock && s.generation===generation && s.epoch===epoch;
  function serial(s,work) {
    const result=s.operation.catch(()=>{}).then(work);s.operation=result.catch(()=>{});return result;
  }
  function stopTimer(s){if(s.timer){cancel(s.timer);s.timer=null;}s.nextReconnectAt=null;}
  function broadcast(s,data) {
    const body=`data: ${JSON.stringify({account_key:s.key,...data})}\n\n`;
    for(const client of s.clients){try{if(!client.writableEnded)client.write(body);}catch{s.clients.delete(client);}}
  }
  async function event(action,data) {
    if(!configured())return;
    await publish(action,data);
  }
  async function status(s,estado,extra={}) {
    const notices={
      conectando:['info','🟠 WhatsApp conectando…'],
      pendiente_qr:['warn','🟠 WhatsApp pendiente de vinculación: escaneá el QR.'],
      conectada:['info',ready(s.key) ? '🟢 WhatsApp conectado correctamente y listo para enviar.' : '🟠 WhatsApp conectado; esperando identidad de la cuenta.'],
      desconectada:['warn','🟠 WhatsApp desconectado.'],
      reconectando:['warn','🟠 WhatsApp reconectando automáticamente.'],
      pausa_reconexion:['warn','🟠 WhatsApp en pausa por intentos de reconexión. Se reintentará automáticamente.'],
      conflicto:['error','🔴 WhatsApp detectó un conflicto de sesión. Reconexión temporalmente en espera.'],
      requiere_vinculacion:['error','🔴 WhatsApp perdió la sesión. Necesita volver a vincularse con QR.'],
      qr_expirado:['warn','🟠 El QR de WhatsApp expiró. Generá uno nuevo.'],
    };
    if(s.consoleStatus!==estado){
      s.consoleStatus=estado;
      const notice=notices[estado];
      if(notice)logger[notice[0]]?.(notice[1],{account_key:s.key,...(estado==='conectada' && extra.numero ? {numero:extra.numero} : {}),...(s.nextReconnectAt ? {reconnect_at:new Date(s.nextReconnectAt).toISOString()} : {})});
    }
    lastObserved=Math.max(now(),lastObserved+1);
    try{await event('accounts.status',{account_key:s.key,estado,observado_at:new Date(lastObserved).toISOString(),
      last_error:s.lastDisconnect?.message || null,reconnect_until:s.nextReconnectAt ? new Date(s.nextReconnectAt).toISOString():null,...extra});}
    catch(error){logger.error?.('No se pudo guardar un evento de cuenta',{account_key:s.key,error:error.message});}
  }
  function endSocket(sock) {try{sock?.end?.(new Error('runtime_stop'));}catch{}try{sock?.ws?.close?.();}catch{}}
  function retry(s,reason,{immediate=false,conflict=false}={}) {
    if(s.timer || s.blocked || s.requiresRelink || s.status==='qr_expired')return;
    const time=now();s.attempts=s.attempts.filter(t=>time-t<600000);
    let delay;
    if(conflict){s.cooldownUntil=time+conflictMs;s.status='conflict_detected';delay=conflictMs;}
    else if(s.cooldownUntil>time){delay=s.cooldownUntil-time;s.status='reconnect_cooldown';}
    else if(s.attempts.length>=positive('WA_MAX_RECONNECT_ATTEMPTS',8)){
      delay=positive('WA_RECONNECT_COOLDOWN_MS',300000);s.cooldownUntil=time+delay;s.status='reconnect_cooldown';
    }else{
      const base=immediate?1000:Math.min(positive('WA_RECONNECT_DELAY_MS',5000)*2**Math.min(s.attempts.length,5),60000);
      delay=Math.max(1000,Math.round(base*(immediate?1:0.8+random()*0.4)));s.status='reconnecting';
    }
    s.nextReconnectAt=time+delay;
    broadcast(s,{status:s.status,reason,delayMs:delay,cooldownUntil:s.cooldownUntil || null});
    void status(s,s.status==='conflict_detected'?'conflicto':s.status==='reconnect_cooldown'?'pausa_reconexion':'reconectando');
    const epoch=s.epoch;
    s.timer=schedule(()=>{
      s.timer=null;s.nextReconnectAt=null;
      if(s.epoch!==epoch || s.blocked)return;
      s.attempts.push(now());
      initWhatsApp(s.key,{allowQr:s.manualQr}).catch(error=>{logger.error?.('Fallo al reconectar',{account_key:s.key,error:error.message});retry(s,'init_error');});
    },delay);
  }
  async function resolveVersion() {
    const configuredVersion=String(env.WA_SOCKET_VERSION || '').split(/[.,]/).map(Number);
    if(configuredVersion.length===3 && configuredVersion.every(v=>Number.isInteger(v)&&v>=0))return configuredVersion;
    if(version)return version;
    try{const result=await bounded(fetchVersion(),Math.min(startupMs,10000),'Consulta de versión agotada');if(result?.isLatest && Array.isArray(result.version))return version=result.version;}
    catch(error){logger.warn?.('Se usará versión de respaldo de WhatsApp',{error:error.message});}
    return [2,3000,1043126001];
  }
  async function receive(s,sock,raw,epoch) {
    if(s.epoch!==epoch)return;
    if(raw?.key?.remoteJid?.endsWith('@lid') && !raw.key.remoteJidAlt && sock.signalRepository?.lidMapping?.getPNForLID) {
      try {const pn=await bounded(sock.signalRepository.lidMapping.getPNForLID(raw.key.remoteJid),startupMs,'Resolución de contacto agotada');if(pn)raw={...raw,key:{...raw.key,remoteJidAlt:pn}};}catch {}
    }
    const normalized=incomingMessage(raw,sock.user?.id,s.key);if(!normalized)return;
    const {payload,mediaNode,mediaType}=normalized;
    if(mediaNode) {
      if(payload.media.size>maxMedia)payload.media.error='El adjunto supera 5 MB';
      else try {
        const stream=await bounded(downloadContent(mediaNode,mediaType),startupMs,'No se pudo abrir el adjunto');
        payload.media.base64=await collectMedia(stream,maxMedia,startupMs);
      }catch(error){payload.media.error=String(error.message).slice(0,300);}
    }
    await event('messages.receive',payload);s.lastMessageAt=new Date(now()).toISOString();
  }
  async function initWhatsApp(key='default',{manual=false,allowQr=manual}={}) {
    const s=stateOf(key),epoch=s.epoch;
    return serial(s,async()=>{
      if(epoch!==s.epoch || s.cooldownUntil>now() || (!manual && s.timer))return;
      if(manual){s.blocked=false;s.manualQr=true;s.cooldownUntil=0;stopTimer(s);}
      else if(s.blocked || s.requiresRelink || s.status==='qr_expired' || s.cooldownUntil>now())return;
      if(s.sock && ['connected','connecting','qr'].includes(s.status))return;
      if(manual && s.requiresRelink){await s.credentialWrite;await clearAuth(s.sessionPath);s.requiresRelink=false;}
      if(!allowQr && !await hasAuth(s.sessionPath))return;
      if(epoch!==s.epoch)return;
      stopTimer(s);s.status='connecting';await status(s,'conectando');
      try {
        const {state,saveCreds}=await bounded(loadAuth(s.sessionPath),startupMs,'Lectura de sesión agotada');
        if(!allowQr && !state.creds?.me?.id && !state.creds?.registered){s.status='disconnected';await status(s,'desconectada');return;}
        const resolved=await resolveVersion();if(epoch!==s.epoch)return;
        const generation=++s.generation;
        const sock=makeSocket({auth:state,version:resolved,printQRInTerminal:false,syncFullHistory:false,
          browser:['Windows','Google Chrome','145.0.0'],markOnlineOnConnect:false,fireInitQueries:false,
          shouldSyncHistoryMessage:()=>false,shouldIgnoreJid:jid=>jid==='status@broadcast'});
        s.sock=sock;
        const active=()=>current(s,sock,generation,epoch);
        const safe=(label,work)=>Promise.resolve().then(work).catch(error=>logger.error?.(label,{account_key:s.key,error:error.message}));
        sock.ev.on('creds.update',()=>{
          if(!active())return;
          s.credentialWrite=s.credentialWrite.catch(()=>{}).then(()=>active()?saveCreds():undefined);
          void s.credentialWrite.catch(error=>logger.error?.('Fallo guardando autenticación',{account_key:s.key,error:error.message}));
        });
        sock.ev.on('connection.update',update=>serial(s,async()=>{
          if(!active())return;
          const {connection,qr,lastDisconnect}=update;
          if(qr){s.qr=qr;s.lastQrAt=new Date(now()).toISOString();s.status='qr';await status(s,'pendiente_qr',{touchQr:true});broadcast(s,{status:'qr',qr});}
          if(connection==='open'){
            s.status='connected';s.qr=null;s.lastDisconnect=null;s.requiresRelink=false;s.cooldownUntil=0;stopTimer(s);s.lastConnectedAt=new Date(now()).toISOString();
            await status(s,'conectada',{numero:String(sock.user?.id || '').split('@')[0].split(':')[0],touchConnected:true});broadcast(s,{status:'connected'});
          }
          if(connection!=='close')return;
          await s.credentialWrite.catch(()=>{});
          if(!active())return;
          s.sock=null;endSocket(sock);s.qr=null;s.status='disconnected';
          const error=lastDisconnect?.error,code=Number(error?.output?.statusCode || error?.data?.statusCode || 0);
          const message=String(error?.message || ''),lower=message.toLowerCase();
          s.lastDisconnect={status_code:code || null,reason:message, message,at:new Date(now()).toISOString()};
          if(s.blocked)return;
          const invalid=[401,403,405,411].includes(code) || (code===500 && !lower.includes('stream errored (ack)'));
          if(invalid){s.requiresRelink=true;s.status='session_lost';s.manualQr=false;await status(s,'requiere_vinculacion',{touchDisconnected:true});broadcast(s,{status:'session_lost',reason:message,requiresQr:true,sessionPreserved:true});return;}
          if(lower.includes('qr refs attempts ended') || (code===408 && s.manualQr && !state.creds?.me?.id && !state.creds?.registered)){
            s.status='qr_expired';s.manualQr=false;await status(s,'qr_expirado',{touchDisconnected:true});broadcast(s,{status:'qr_expired',requiresQr:true});return;
          }
          await status(s,'desconectada',{touchDisconnected:true});
          retry(s,message || `status_${code}`,{immediate:code===515,conflict:code===440 || lower.includes('conflict')});
        }).catch(error=>logger.error?.('Fallo procesando conexión',{account_key:s.key,error:error.message})));
        // rc14 no registra CB:status: confirmar sólo en el socket vigente.
        sock.ws?.on?.('CB:status',node=>{
          if(active() && node?.attrs?.id && node?.attrs?.from)void safe('Fallo confirmando paquete de estado',()=>sock.sendMessageAck(node));
        });
        sock.ev.on('messages.update',updates=>{
          if(!active())return;
          for(const item of updates || []){
            const payload=outgoingStatus(item,s.key,new Date(now()));
            if(payload){s.lastOutgoingAt=payload.observado_at;void safe('Fallo guardando estado de mensaje',()=>event('messages.status',payload));}
          }
        });
        sock.ev.on('messages.upsert',({messages=[],type}={})=>{
          if(!active() || !['notify','append'].includes(type))return;
          for(const raw of messages)s.incoming=s.incoming.catch(()=>{}).then(()=>receive(s,sock,raw,epoch));
          void s.incoming.catch(error=>logger.error?.('Fallo guardando recepción',{account_key:s.key,error:error.message}));
        });
      }catch(error){if(epoch===s.epoch){logger.error?.('🔴 No se pudo iniciar WhatsApp.',{account_key:s.key,error:error.message});s.status='disconnected';retry(s,'startup_error');}throw error;}
    });
  }
  async function disconnectWhatsAppAccount(key='default') {
    const s=stateOf(key);++s.epoch;s.blocked=true;s.manualQr=false;stopTimer(s);
    return serial(s,async()=>{
      const sock=s.sock;s.sock=null;++s.generation;endSocket(sock);
      await s.credentialWrite.catch(()=>{});await clearAuth(s.sessionPath);
      s.status='disconnected';s.qr=null;s.requiresRelink=false;s.cooldownUntil=0;s.attempts=[];
      await status(s,'desconectada',{touchDisconnected:true});broadcast(s,{status:'disconnected',reason:'manual_disconnect',requiresQr:true});
    });
  }
  function getWhatsAppAccountStatus(key='default') {
    const s=stateOf(key);
    return {account_key:s.key,session_path:s.sessionPath,status:s.status,connected:ready(key),has_qr:Boolean(s.qr),qr_clients:s.clients.size,
      user:s.sock?.user || null,session_preserved:true,last_disconnect:s.lastDisconnect,last_connected_at:s.lastConnectedAt,
      last_qr_at:s.lastQrAt,last_message_at:s.lastMessageAt,last_outgoing_at:s.lastOutgoingAt,
      reconnect_at:s.nextReconnectAt?new Date(s.nextReconnectAt).toISOString():null,cooldown_until:s.cooldownUntil || null};
  }
  function getWhatsAppLinkState(key='default') { const s=stateOf(key);return {connected:ready(key),qr:ready(key)?null:s.qr,status:s.status}; }
  function addQRClient(res,key='default'){
    const s=stateOf(key);s.clients.add(res);broadcast(s,{status:s.status,requiresQr:s.requiresRelink,...(s.qr?{qr:s.qr}:{})});
    res.on('close',()=>s.clients.delete(res));
  }
  async function restoreAccounts(accounts){for(const account of accounts || []){if(account.fecha_baja && account.fecha_baja!=='0000-00-00 00:00:00')continue;await initWhatsApp(account.account_key || 'default').catch(error=>logger.error?.('Fallo restaurando cuenta',{account_key:account.account_key,error:error.message}));}}
  return {initWhatsApp,disconnectWhatsAppAccount,getSock:key=>stateOf(key).sock,isWhatsAppReady:ready,getWhatsAppAccountStatus,getWhatsAppLinkState,
    addQRClient,restoreAccounts,listWhatsAppRuntimeAccounts:()=>Array.from(sessions.keys()).map(getWhatsAppAccountStatus),
    getDefaultAccountKey:()=>'default',clearSessionFiles:key=>disconnectWhatsAppAccount(key)};
}
