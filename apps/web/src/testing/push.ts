// Notifications on the phone for component tests: a browser without them unless a test says otherwise.
import { type Mock, vi } from 'vitest';
import type { Push } from '../platform/pwa/push.ts';

type FakePush = { readonly [K in keyof Push]: Mock<Push[K]> };

export const fakePush = (over: Partial<FakePush> = {}): FakePush => ({
  permission: vi.fn(() => undefined),
  ask: vi.fn(async () => 'granted'),
  connect: vi.fn(async () => ({ kind: 'on' })),
  refresh: vi.fn(),
  forget: vi.fn(async () => undefined),
  ...over,
});
