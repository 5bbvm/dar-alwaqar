// What the app hands a role's layout (D-100): the signed-in user, the two session actions and the
// app's one API instance. The session rules stay in one place (app/): the layout's screens read and
// write their own data through `api`, whose session signal the app already wires (T0.7b, D-103).
import type { Role } from '@dar-alwaqar/shared';
import type { Api, CurrentUser } from '../../platform/api/client.ts';
import type { InstallStore } from '../../platform/pwa/install.ts';
import type { Push } from '../../platform/pwa/push.ts';

/** A message for the user after a failed action, with the request ID when the server gave one. */
export interface ShellMessage {
  readonly text: string;
  readonly requestId?: string | undefined;
}

/**
 * A session action resolves with the message to show when it failed. On success the page is
 * replaced, so it never resolves (and the control stays busy until the new page loads). Null: the
 * layout asks something first, so the sheet closes (T1.3a).
 */
export type SessionAction = () => Promise<ShellMessage | null>;

export interface RoleLayoutProps {
  readonly user: CurrentUser;
  /** The app's API, with the session signal wired: a 401 ends the session everywhere. */
  readonly api: Api;
  readonly onSignOut: SessionAction;
  readonly onSwitchRole: (role: Role) => Promise<ShellMessage | null>;
  /** Called once the layout has mounted, so a later chunk failure may reload again (S7). */
  readonly onLoaded: () => void;
  /**
   * A lazy part failed to download. Returns true when the app reloads to fetch the current version
   * (online, and not already that reload, S7); false means the caller shows its own retry.
   */
  readonly onChunkFailure: () => boolean;
  /** Keeps a new version of the app from replacing this page until released (T1.3a). */
  readonly holdUpdates: () => () => void;
  /** The install card's state, shown on the role's home page (design §5.4). */
  readonly install: InstallStore;
  /** The notifications on this phone (T3.2). */
  readonly push: Push;
}
