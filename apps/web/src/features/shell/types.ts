// What the app hands a role's layout (D-100): the signed-in user and the two session actions. The
// layout never calls the API itself, so the session rules stay in one place (app/).
import type { Role } from '@dar-alwaqar/shared';
import type { CurrentUser } from '../../platform/api/client.ts';
import type { InstallStore } from '../../platform/pwa/install.ts';

/** A message for the user after a failed action, with the request ID when the server gave one. */
export interface ShellMessage {
  readonly text: string;
  readonly requestId?: string | undefined;
}

/**
 * A session action resolves with the message to show when it failed. On success the page is
 * replaced, so it never resolves (and the control stays busy until the new page loads).
 */
export type SessionAction = () => Promise<ShellMessage>;

export interface RoleLayoutProps {
  readonly user: CurrentUser;
  readonly onSignOut: SessionAction;
  readonly onSwitchRole: (role: Role) => Promise<ShellMessage>;
  /** Called once the layout has mounted, so a later chunk failure may reload again (S7). */
  readonly onLoaded: () => void;
  /**
   * A lazy part failed to download. Returns true when the app reloads to fetch the current version
   * (online, and not already that reload, S7); false means the caller shows its own retry.
   */
  readonly onChunkFailure: () => boolean;
  /** The install card's state, shown on the role's home page (design §5.4). */
  readonly install: InstallStore;
}
