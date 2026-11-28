import { toCrmJid } from '../utils/cleanNumber.js';

export function unwrapMessage(message) {
  let value=message;
  for(let n=0;n<10;n++) {
    const wrapped=value?.ephemeralMessage || value?.viewOnceMessage || value?.viewOnceMessageV2 || value?.viewOnceMessageV2Extension || value?.documentWithCaptionMessage || value?.deviceSentMessage;
    if(!wrapped?.message) return value;
    value=wrapped.message;
  }
  return value;
}
export function incomingMessage(raw,self,accountKey) {
  const key=raw?.key;
  if(!key?.id || key.fromMe || !key.remoteJid || /@(g\.us|broadcast|newsletter)$/.test(key.remoteJid)) return null;
  const content=unwrapMessage(raw.message);
  if(!content || content.protocolMessage || content.senderKeyDistributionMessage) return null;
  const type=['conversation','extendedTextMessage','imageMessage','documentMessage','audioMessage','videoMessage','stickerMessage','buttonsResponseMessage','listResponseMessage'].find(k=>content[k]!=null);
  if(!type) return null;
  const node=content[type];
  const text=type==='conversation' ? node : node.text || node.caption || node.fileName || node.selectedDisplayText || node.singleSelectReply?.selectedRowId || '';
  const from=toCrmJid(key.remoteJidAlt || key.remoteJid),to=toCrmJid(self);
  if(!from || !to) return null;
  const mediaType={imageMessage:'image',documentMessage:'document',audioMessage:'audio',videoMessage:'video',stickerMessage:'sticker'}[type];
  const timestamp=Number(raw.messageTimestamp);
  let date=Number.isFinite(timestamp) && timestamp>0 ? new Date(timestamp*1000) : new Date();
  if(!Number.isFinite(date.getTime()))date=new Date();
  return {
    payload:{account_key:accountKey,id_msg:String(key.id),from,to,chat_id:toCrmJid(key.remoteJid),message:Array.from(String(text)).slice(0,4000).join(''),
      tipo:mediaType || 'text',fecha_reg:date.toISOString().slice(0,19).replace('T',' '),
      media:mediaType ? {mimetype:String(node.mimetype || ''),nombre:String(node.fileName || ''),size:Number(node.fileLength || 0)} : null},
    mediaNode:mediaType ? node : null,mediaType,
  };
}
export function outgoingStatus(item,accountKey,now=new Date()) {
  const status=Number(item?.update?.status);
  if(!item?.key?.fromMe || !item.key.id || item.update?.status==null || !Number.isInteger(status) || status<0 || status>5) return null;
  return {account_key:accountKey,id_msg:String(item.key.id),status,
    error_code:status===0 ? String(item.update.messageStubParameters?.[0] || '') : '',observado_at:now.toISOString()};
}
export async function collectMedia(stream,maxBytes,timeoutMs=15000) {
  let size=0;const chunks=[];let timer;
  try {
    await Promise.race([(async()=>{for await(const chunk of stream){size+=chunk.length;if(size>maxBytes)throw new Error('El adjunto supera el límite de recepción');chunks.push(Buffer.from(chunk));}})(),
      new Promise((_,reject)=>{timer=setTimeout(()=>{stream.destroy?.();reject(new Error('Tiempo agotado descargando adjunto'));},timeoutMs);})]);
    return Buffer.concat(chunks).toString('base64');
  } finally {clearTimeout(timer);stream.destroy?.();}
}
