import { describe, expect, it } from 'vitest';
import { buildContract, sortKeys } from './contract.ts';

describe('sortKeys', () => {
  it('sorts object keys recursively and keeps array order', () => {
    expect(JSON.stringify(sortKeys({ b: 1, a: [{ d: 1, c: 2 }, null] }))).toBe(
      '{"a":[{"c":2,"d":1},null],"b":1}',
    );
  });
});

describe('buildContract', () => {
  const contract = JSON.parse(buildContract()) as {
    openapi: string;
    paths: Record<string, unknown>;
    components: { schemas: Record<string, unknown> };
  };

  it('is deterministic', () => {
    expect(buildContract()).toBe(buildContract());
  });

  it('is OpenAPI 3.1 with the real routes only, never the test routes', () => {
    expect(contract.openapi).toBe('3.1.0');
    expect(Object.keys(contract.paths).sort()).toEqual([
      '/api/admin/accounts',
      '/api/admin/accounts/{personId}/disable',
      '/api/admin/accounts/{personId}/enable',
      '/api/admin/accounts/{personId}/reset-password',
      '/api/admin/accounts/{personId}/roles/{role}',
      '/api/admin/admins',
      '/api/admin/admins/members',
      '/api/admin/admins/{personId}',
      '/api/admin/admins/{personId}/disable',
      '/api/admin/admins/{personId}/enable',
      '/api/admin/admins/{personId}/promote',
      '/api/admin/admins/{personId}/reissue',
      '/api/admin/backups/download',
      '/api/admin/backups/latest',
      '/api/admin/class-sessions',
      '/api/admin/class-sessions/cancel',
      '/api/admin/class-sessions/restore',
      '/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}',
      '/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance',
      '/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance/{studentId}',
      '/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}',
      '/api/admin/closures',
      '/api/admin/closures/{closureId}',
      '/api/admin/home',
      '/api/admin/mfa/reset',
      '/api/admin/missing-attendance',
      '/api/admin/notices',
      '/api/admin/notices/seen',
      '/api/admin/people/same-name',
      '/api/admin/people/search',
      '/api/admin/people/{personId}',
      '/api/admin/sections',
      '/api/admin/sections/{sectionId}',
      '/api/admin/sections/{sectionId}/archive',
      '/api/admin/sections/{sectionId}/class-sessions',
      '/api/admin/sections/{sectionId}/past-class-sessions',
      '/api/admin/sections/{sectionId}/schedule',
      '/api/admin/sections/{sectionId}/teachers/{teacherId}',
      '/api/admin/settings',
      '/api/admin/students',
      '/api/admin/students/{studentId}/enrollments',
      '/api/admin/students/{studentId}/enrollments/{enrollmentId}/end',
      '/api/admin/students/{studentId}/enrollments/{enrollmentId}/transfer',
      '/api/admin/students/{studentId}/guardians/{guardianId}',
      '/api/auth/login',
      '/api/auth/logout',
      '/api/auth/me',
      '/api/auth/mfa/code',
      '/api/auth/mfa/enroll/passkey',
      '/api/auth/mfa/enroll/passkey/options',
      '/api/auth/mfa/enroll/totp',
      '/api/auth/mfa/enroll/totp/confirm',
      '/api/auth/mfa/passkey',
      '/api/auth/mfa/passkey/options',
      '/api/auth/mfa/totp',
      '/api/auth/password',
      '/api/auth/reauth',
      '/api/auth/role',
      '/api/health',
      '/api/inbox',
      '/api/inbox/seen',
      '/api/parent/children',
      '/api/parent/children/{studentId}/history',
      '/api/push/key',
      '/api/push/subscriptions',
      '/api/reports/error',
      '/api/reports/vitals',
      '/api/teacher/class-sessions',
      '/api/teacher/class-sessions/cancel',
      '/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}',
      '/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance',
      '/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance/{studentId}',
      '/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}',
      '/api/teacher/students/{studentId}/assignment',
    ]);
  });

  it('keeps the signed-in user the MFA step returns identical to the accounts module’s', () => {
    // mfa's model may not import accounts' (D-062), so the shape is duplicated; this pins them equal.
    const { MfaSignedInUser, CurrentUser } = contract.components.schemas;
    expect(MfaSignedInUser).toBeDefined();
    expect(MfaSignedInUser).toEqual(CurrentUser);
  });

  it('declares the problem schema used by every error response', () => {
    expect(Object.keys(contract.components.schemas)).toContain('Problem');
  });
});
