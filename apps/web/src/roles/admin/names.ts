// How the admin's screens name a person (T0.7b design 4.6): the signed-in admin is «أنت», another
// active admin is named from the admin list, anyone else is «حساب مستخدم» until T1.3, and a notice
// without an actor is «النظام».
import type { AdminList } from '../../platform/api/client.ts';
import { adminStrings } from './strings.ts';

export function personName(id: string | null, selfId: string, admins: AdminList['admins']): string {
  if (id === null) return adminStrings.system;
  if (id === selfId) return adminStrings.you;
  return admins.find((admin) => admin.personId === id)?.fullName ?? adminStrings.userAccount;
}
