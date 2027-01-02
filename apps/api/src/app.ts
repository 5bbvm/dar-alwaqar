// Composition root: platform middleware, then the domain modules (D-062).

import { OpenAPIHono } from '@hono/zod-openapi';
import {
  createAccountsCleanup,
  createAccountsErasure,
  createAccountsModule,
  createSessionResolver,
} from './modules/accounts/index.ts';
import {
  createAttendanceErasure,
  createAttendanceModule,
  createAttendanceUse,
} from './modules/attendance/index.ts';
import { auditModule, createAuditErasure, createDigestCheckJob } from './modules/audit/index.ts';
import { backupModule, createFreshnessJob } from './modules/backup/index.ts';
import { calendarModule, createScheduleEffect } from './modules/calendar/index.ts';
import { directoryModule } from './modules/directory/index.ts';
import {
  createEnrollmentModule,
  createEnrollmentsErasure,
  createGuardianshipsErasure,
  createRoleUse,
  createSectionUse,
} from './modules/enrollment/index.ts';
import {
  createErasureRequestsErasure,
  createErasureRequestsJob,
  createLedgerJob,
} from './modules/erasure/index.ts';
import {
  createEvaluationErasure,
  createEvaluationUse,
  createResealJob,
  evaluationModule,
} from './modules/evaluation/index.ts';
import { familyModule } from './modules/family/index.ts';
import { healthModule } from './modules/health/index.ts';
import {
  createMfaErasure,
  createPendingResolver,
  createSecondFactorGate,
  mfaModule,
} from './modules/mfa/index.ts';
import {
  createNotificationsCleanup,
  createNotificationsErasure,
  notificationsModule,
} from './modules/notifications/index.ts';
import { createAlertJob, observabilityModule } from './modules/observability/index.ts';
import { createErasureService, createStudentsErasure } from './modules/people/index.ts';
import { createPushErasure, createPushJob, pushModule } from './modules/push/index.ts';
import { createAccessRequestsErasure, createAccessRequestsJob } from './modules/restore/index.ts';
import { createSectionsModule, createSectionTeachersErasure } from './modules/sections/index.ts';
import { settingsModule } from './modules/settings/index.ts';
import type { AppConfig } from './platform/config/schema.ts';
import type { ErasureParticipant } from './platform/erasure/participant.ts';
import { sessionContext } from './platform/http/auth.ts';
import { csrf } from './platform/http/csrf.ts';
import {
  createOnError,
  normalizeThrown,
  notFound,
  validationHook,
} from './platform/http/errors.ts';
import { apiBodyLimit } from './platform/http/limits.ts';
import { type PendingResolver, pendingContext } from './platform/http/pending.ts';
import type { SessionResolver } from './platform/http/principal.ts';
import { problem } from './platform/http/problem.ts';
import { requestContext } from './platform/http/request-context.ts';
import { securityHeaders } from './platform/http/security-headers.ts';
import { serviceMode } from './platform/http/service-mode.ts';
import type { ApiApp, ApiModule, AppDeps, AppEnv } from './platform/http/types.ts';
import type { ScheduledJob } from './platform/jobs/job.ts';
import type { AnalyticsReader } from './platform/observability/analytics-reader.ts';
import type { LogSink } from './platform/observability/logger.ts';
import type { ObjectStore } from './platform/storage/object-store.ts';

/** The registry: a new module is added here, and nowhere else. */
export const MODULES: readonly ApiModule[] = [
  healthModule,
  // Accounts' login opens an admin's second-factor step through the mfa module's gate (T0.5b), and asks
  // the modules above it whether a role is still in use (T1.3b).
  createAccountsModule({ secondFactor: createSecondFactorGate, roleUse: createRoleUse }),
  // The second-factor routes: verify, enrol and the peer reset (T0.5b).
  mfaModule,
  // The admins' security notices (T0.5b).
  auditModule,
  // The newest backup and its download (D-108).
  backupModule,
  // The web app's error and Web Vitals reports (D-109).
  observabilityModule,
  // The center's phone and group link (T1.1).
  settingsModule,
  // The sections, their schedules and teachers (T1.2); a section with students stays (T1.4).
  // The calendar above them says what a new schedule does to its sessions (T2.1).
  createSectionsModule({ sectionUse: createSectionUse, scheduleEffect: createScheduleEffect }),
  // The closures, and the extra and cancelled sessions (T2.1).
  calendarModule,
  // Students, their parents and their sections (T1.3a, T1.3b, T1.4). A stay with attendance keeps its days (T2.2).
  createEnrollmentModule({ attendance: createAttendanceUse }),
  // The parents' inbox (T3.1). Attendance and the evaluation write into it.
  notificationsModule,
  // The phones that get a push (T3.2). Attendance and the evaluation arm it.
  pushModule,
  // A teacher's sessions and their attendance (T2.2). An evaluation goes before its student is absent (T2.4).
  createAttendanceModule({ evaluation: createEvaluationUse }),
  // A student's evaluation in a session, and the next assignment (T2.4).
  evaluationModule,
  // What a parent reads about their own children (T3.3).
  familyModule,
  // The admins' lists and the person page: reads only, above the modules it reads (T1.3a).
  directoryModule,
];

/**
 * The erasure participants (D-089): every module that holds person-linked rows adds its own here, and
 * nowhere else. The coverage test checks this list against the migrated schema.
 */
export function erasureParticipants(deps: AppDeps): readonly ErasureParticipant[] {
  return [
    createAccountsErasure(deps),
    createAuditErasure(),
    createMfaErasure(deps),
    createPushErasure(deps),
    createErasureRequestsErasure(),
    createAccessRequestsErasure(),
    // Before the links and the attendance they refer to.
    createNotificationsErasure(deps),
    // Before the attendance it refers to.
    createEvaluationErasure(deps),
    // Before the students: attendance, links and enrolments refer to the student's row, which a hard delete removes.
    createAttendanceErasure(deps),
    createGuardianshipsErasure(deps),
    createEnrollmentsErasure(deps, createAttendanceUse),
    createSectionTeachersErasure(deps),
    createStudentsErasure(deps),
  ];
}

/** The erasure service, wired with every participant. No route calls it yet (ROADMAP); the
 * account holder's requests do (D-107). */
export function createErasure(deps: AppDeps) {
  return createErasureService(deps, erasureParticipants(deps));
}

/**
 * The scheduled jobs (D-107), the most important first: the jobs of one schedule share its CPU limit.
 * A new job is added here, and nowhere else. The erasure ledger goes only to the job that needs it:
 * no request handler can reach it.
 */
export function createJobs(
  deps: AppDeps,
  ledger: ObjectStore,
  analytics: AnalyticsReader | null,
): readonly ScheduledJob[] {
  return [
    createLedgerJob(deps, ledger),
    createErasureRequestsJob(deps, ledger, { erasure: createErasure(deps) }),
    createAccessRequestsJob(deps),
    createFreshnessJob(deps),
    createDigestCheckJob(deps),
    createPushJob(deps),
    // After a change of the notes' keys (D-136).
    createResealJob(deps),
    createAccountsCleanup(deps),
    createNotificationsCleanup(deps),
    // Last: it only reads the counts, and the jobs before it may add to them.
    createAlertJob(deps, analytics),
  ];
}

export interface AppOptions {
  /** Test-only modules (never passed by the Worker entry). */
  readonly extraModules?: readonly ApiModule[];
  /** Test-only: replaces a registered module, by name (for example accounts with other limits). */
  readonly moduleOverrides?: Readonly<Record<string, ApiModule>>;
  /** Test-only: replaces the session resolver. */
  readonly sessionResolver?: SessionResolver;
  /** Test-only: replaces the pending (second-factor step) resolver. */
  readonly pendingResolver?: PendingResolver;
  /** Where log lines go; defaults to the console. */
  readonly logSink?: LogSink;
}

export function createApp(deps: AppDeps, options: AppOptions = {}): ApiApp {
  const { config } = deps;
  const app = new OpenAPIHono<AppEnv>({ strict: true, defaultHook: validationHook });
  app.use(
    '*',
    requestContext({
      minLevel: config.environment === 'development' ? 'debug' : 'info',
      ...(options.logSink === undefined ? {} : { sink: options.logSink }),
    }),
  );
  app.use('*', securityHeaders);
  app.use('*', serviceMode(config.serviceMode));
  app.use('*', apiBodyLimit);
  app.use('*', normalizeThrown);
  // CSRF runs before the session is read: a cross-origin request never reaches the database.
  app.use('*', csrf(config.appOrigin));
  app.use('*', sessionContext(options.sessionResolver ?? createSessionResolver(deps)));
  // The second-factor step's cookie, read lazily like the session: only pending routes resolve it.
  app.use('*', pendingContext(options.pendingResolver ?? createPendingResolver(deps)));
  const registered = MODULES.map((module) => options.moduleOverrides?.[module.name] ?? module);
  for (const module of [...registered, ...(options.extraModules ?? [])]) module.register(app, deps);
  app.notFound(notFound);
  app.onError(createOnError(deps.errors));
  return app;
}

/**
 * The app served when a binding is missing (D-111): every request gets a 503 `internal_error`, with
 * the same headers, request ID and access log as the real app, and nothing reaches a module.
 */
export function createUnavailableApp(config: AppConfig, options: AppOptions = {}): ApiApp {
  const app = new OpenAPIHono<AppEnv>({ strict: true });
  app.use(
    '*',
    requestContext({
      minLevel: config.environment === 'development' ? 'debug' : 'info',
      ...(options.logSink === undefined ? {} : { sink: options.logSink }),
    }),
  );
  app.use('*', securityHeaders);
  app.all('/*', (c) => problem(c, 503, 'internal_error'));
  return app;
}
