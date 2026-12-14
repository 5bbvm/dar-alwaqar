// The contract between the app and the admin second-factor step (T0.7b, D-103): the app loads the
// step lazily from roles/admin/sign-in/entry.tsx and renders it with these props, as it does a role
// layout with RoleLayoutProps. Types only: nothing here reaches the entry chunk.
import type { ComponentType } from 'react';
import type { Api, CurrentUser, PendingStep } from '../../platform/api/client.ts';
import type { Wait } from './request-flow.ts';

export type StepApi = Pick<
  Api,
  | 'mfaTotp'
  | 'mfaPasskeyOptions'
  | 'mfaPasskey'
  | 'mfaCode'
  | 'enrolTotp'
  | 'enrolTotpConfirm'
  | 'enrolPasskeyOptions'
  | 'enrolPasskey'
>;

export interface StepEvents {
  /** The second factor is done and the session exists (after the recovery codes, if any). */
  readonly onSignedIn: (user: CurrentUser) => void;
  /** The step died: back to the login form with this notice. */
  readonly onEnded: (notice: string) => void;
  /** «إلغاء»: the step ends and the login form shows. */
  readonly onCancel: () => void;
}

export interface SignInStepProps extends StepEvents {
  readonly api: StepApi;
  readonly step: PendingStep;
  readonly wait?: Wait;
}

export interface SignInStepModule {
  readonly default: ComponentType<SignInStepProps>;
}
