import makeWASocket,{useMultiFileAuthState,fetchLatestWaWebVersion,downloadContentFromMessage} from '@whiskeysockets/baileys';
import { access } from 'node:fs/promises';
import path from 'node:path';
import Pino from 'pino';
import { clearAuthFiles } from './utils/sessionFiles.js';
import { apiConfigured } from './services/cuotafacil_api.js';
import { getApiOutbox } from './services/api_outbox.js';
import { createWhatsAppRuntime } from './services/whatsapp_runtime.js';
const runtime=createWhatsAppRuntime({
  makeSocket:options=>makeWASocket({...options,logger:Pino({level:process.env.WA_BAILEYS_LOG_LEVEL || 'silent'})}),
  loadAuth:useMultiFileAuthState,fetchVersion:fetchLatestWaWebVersion,clearAuth:clearAuthFiles,
  hasAuth:async dir=>{try{await access(path.join(dir,'creds.json'));return true;}catch{return false;}},
  downloadContent:downloadContentFromMessage,configured:apiConfigured,publish:(action,data)=>getApiOutbox().publish(action,data),
});
export const {initWhatsApp,disconnectWhatsAppAccount,getSock,isWhatsAppReady,getWhatsAppAccountStatus,getWhatsAppLinkState,addQRClient,restoreAccounts,
  listWhatsAppRuntimeAccounts,getDefaultAccountKey,clearSessionFiles}=runtime;
