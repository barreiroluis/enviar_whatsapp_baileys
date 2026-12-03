// Respuesta breve para enlaces de vinculación: inicializar en segundo plano, sin SSE.
export function createQrLinkHandler({resolveAccountKey,initWhatsApp,getLinkState,now=Date.now,onError=()=>{}}) {
  const preparing=new Map();
  return (req,res)=>{
    const key=String(req.params.accountKey || '');
    if(!/^[a-zA-Z0-9_-]{1,80}$/.test(key)) return res.status(400).json({ok:false,status:'invalid'});
    const state=getLinkState(key);
    if(state.connected) return res.json({ok:true,status:'connected',account_key:key});
    if(state.qr) return res.json({ok:true,status:'qr',qr:state.qr,account_key:key});
    const previous=preparing.get(key);
    if(!previous || (!previous.pending && now()-previous.at>=15000)) {
      const operation={at:now(),pending:true};preparing.set(key,operation);
      // No reiniciar el contenedor ni desvincular cuentas: solo solicitar la vinculación existente.
      void Promise.resolve().then(async()=>{
        await resolveAccountKey({account_key:key});
        await initWhatsApp(key,{manual:true});
      }).catch(error=>onError(error,key)).finally(()=>{operation.pending=false;});
    }
    res.json({ok:true,status:'generating',account_key:key});
  };
}
