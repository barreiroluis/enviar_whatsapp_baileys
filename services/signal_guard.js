// Observe failures after libsignal exhausted its session candidates. Never change
// ciphertext, authentication, session keys or the original error.
export function observeSignalFailures(repository, onFailure) {
  for (const name of ['decryptMessage','decryptGroupMessage']) {
    if(typeof repository[name]!=='function')continue;
    const decrypt=repository[name].bind(repository);
    repository[name]=async(...args)=>{
      try {return await decrypt(...args);}
      catch(error) {
        if(/\bBad MAC\b/i.test(String(error?.message || ''))) {
          try {onFailure();} catch {}
        }
        throw error;
      }
    };
  }
  return repository;
}
