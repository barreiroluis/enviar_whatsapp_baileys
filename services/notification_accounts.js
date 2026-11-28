import { cuotafacilRequest } from './cuotafacil_api.js';

export async function getNotificationAccounts() {
  return (await cuotafacilRequest('accounts.list')).accounts;
}
export async function resolveAccountKey({ account_key, id_sucursal } = {}) {
  return (await cuotafacilRequest('accounts.resolve',{account_key:account_key || '',id_sucursal:Number(id_sucursal || 0)})).account.account_key;
}
export async function createNotificationAccount(data) {
  return (await cuotafacilRequest('accounts.create',data)).account;
}
export async function deleteNotificationAccount(account_key) {
  await cuotafacilRequest('accounts.delete',{account_key});
}
