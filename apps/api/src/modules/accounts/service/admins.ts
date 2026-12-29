// The centre's active admins (T0.7b): the accounts module knows who holds the role, and the people
// module supplies the names (modules never read each other's tables, D-062). An admin whose person
// is no longer active has no name and is left out. The list is uncapped because a centre has only a
// handful of admins: never copy this onto a list that grows with the centre (students, parents).
import { getPersonNames } from '../../people/index.ts';
import type { AdminList } from '../model.ts';
import type { AccountsContext } from './context.ts';

const byName = new Intl.Collator('ar', { sensitivity: 'base' });

type Named = { readonly personId: string; readonly fullName: string };
/** One order for every list of the admins. */
export const byNameThenId = (a: Named, b: Named): number =>
  byName.compare(a.fullName, b.fullName) ||
  (a.personId < b.personId ? -1 : a.personId > b.personId ? 1 : 0);

export async function listActiveAdmins(
  context: Pick<AccountsContext, 'deps' | 'repo'>,
  callerId: string,
): Promise<AdminList> {
  const ids = await context.repo.activeAdminIds();
  const people = await getPersonNames(context.deps, ids);
  const admins = people
    .map((person) => ({
      personId: person.id,
      fullName: person.fullName,
      self: person.id === callerId,
    }))
    .sort(byNameThenId);
  return { admins };
}
