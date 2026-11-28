import makeWASocket,{useMultiFileAuthState,fetchLatestWaWebVersion,downloadContentFromMessage,DEFAULT_CONNECTION_CONFIG} from '@whiskeysockets/baileys';
import { access } from 'node:fs/promises';
import path from 'node:path';
import Pino from 'pino';
import { clearAuthFiles } from './utils/sessionFiles.js';
import { apiConfigured } from './services/cuotafacil_api.js';
import { getApiOutbox } from './services/api_outbox.js';
import { observeSignalFailures } from './services/signal_guard.js';
import { createWhatsAppRuntime } from './services/whatsapp_runtime.js';
const runtime=createWhatsAppRuntime({
  makeSocket:options=>{
    const {onDecryptionFailure,...socketOptions}=options;
    return makeWASocket({...socketOptions,logger:Pino({level:process.env.WA_BAILEYS_LOG_LEVEL || 'silent'}),
      makeSignalRepository:(...args)=>observeSignalFailures(DEFAULT_CONNECTION_CONFIG.makeSignalRepository(...args),onDecryptionFailure),
    });
  },
  loadAuth:useMultiFileAuthState,fetchVersion:fetchLatestWaWebVersion,clearAuth:clearAuthFiles,
  hasAuth:async dir=>{try{await access(path.join(dir,'creds.json'));return true;}catch{return false;}},
  downloadContent:downloadContentFromMessage,configured:apiConfigured,publish:(action,data)=>getApiOutbox().publish(action,data),
});
export const {initWhatsApp,disconnectWhatsAppAccount,getSock,isWhatsAppReady,getWhatsAppAccountStatus,addQRClient,restoreAccounts,
  listWhatsAppRuntimeAccounts,getDefaultAccountKey,clearSessionFiles}=runtime;
