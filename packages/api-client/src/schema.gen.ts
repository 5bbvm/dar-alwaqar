// GENERATED from apps/api/openapi.json by `pnpm generate`. Do not edit (D-059).

export type paths = {
    "/api/admin/accounts": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a teacher or a parent, with an account and a temporary password */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["CreateAccountRequest"];
                };
            };
            responses: {
                /** @description Created. The temporary password is shown once, for the printed slip. */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccountSlip"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/accounts/{personId}/disable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Disable an account and end its sessions */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Disabled, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/accounts/{personId}/enable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Enable a disabled account */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Enabled, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/accounts/{personId}/reset-password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Replace an account's password with a temporary one and end its sessions */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Reset. The temporary password is shown once, for the printed slip. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AccountSlip"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/accounts/{personId}/roles/{role}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Give an account the teacher or the parent role and end its sessions */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                    role: "teacher" | "parent";
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Given, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        /** Take the teacher or the parent role from an account and end its sessions */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                    role: "teacher" | "parent";
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Taken, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/admins": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The active admins, by name (ID and name only) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The active admins; `self` marks the caller */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminList"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        /** Create a new admin, with a temporary password and an enrolment code */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["AddAdminRequest"];
                };
            };
            responses: {
                /** @description Created. The password and the code are shown once, for a face-to-face handover. */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminSlip"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/admins/members": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Every admin, with their status and whether their second factor is set up */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The admins, disabled ones too; `self` marks the caller */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminMembers"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/admins/{personId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Take the admin role from another admin, with their sessions and second factor */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Taken */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/admins/{personId}/disable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Disable another admin and end their sessions */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Disabled, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/admins/{personId}/enable": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Enable another admin */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Enabled, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/admins/{personId}/promote": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Give an existing account the admin role, end its sessions and issue an enrolment code */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Given. The code is shown once; the password stays the same. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminSetupCode"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/admins/{personId}/reissue": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** A new password and enrolment code for an admin who never finished enrolling */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Issued. The password and the code are shown once. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminSlip"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/backups/download": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Download one encrypted backup; every admin is notified */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["BackupDownloadRequest"];
                };
            };
            responses: {
                /** @description The age-encrypted backup: one file, or an archive of its parts */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/octet-stream": string;
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/backups/latest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The newest nightly backup, or null when there is none */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The newest backup */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["LatestBackup"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/class-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Add an extra session to a section */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["AddClassSessionRequest"];
                };
            };
            responses: {
                /** @description Added */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/class-sessions/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Cancel a session that has no attendance */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ClassSessionKey"];
                };
            };
            responses: {
                /** @description Cancelled, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/class-sessions/restore": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Undo the cancellation of a session */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ClassSessionKey"];
                };
            };
            responses: {
                /** @description Not cancelled, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** One session, with its students and what was submitted */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The session and its students */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SessionAttendance"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Submit the attendance: the exceptions, and everyone else as present */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SubmitAttendanceRequest"];
                };
            };
            responses: {
                /** @description The session and its students */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SessionAttendance"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance/{studentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Correct one student's status */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["CorrectAttendanceRequest"];
                };
            };
            responses: {
                /** @description The session and its students */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SessionAttendance"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** One student's evaluation in a session */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The student and their evaluation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StudentEvaluation"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        /** Save one student's evaluation in a session */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SaveEvaluationRequest"];
                };
            };
            responses: {
                /** @description The student and their evaluation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StudentEvaluation"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/closures": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The days without classes, the latest first */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The closures */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Closures"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        /** Add days without classes */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["CreateClosureRequest"];
                };
            };
            responses: {
                /** @description Saved, or the first day that has attendance */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ClosureResult"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/closures/{closureId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Remove a closure, which brings its sessions back */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    closureId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Removed */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/home": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The center's numbers and today's sessions */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The numbers, and every session of today */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["AdminHome"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/mfa/reset": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Reset another admin's second factor and issue a one-time enrolment code */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["MfaPeerResetRequest"];
                };
            };
            responses: {
                /** @description Reset: every session, step, factor and code of the admin ended. The enrolment code is shown once, for a face-to-face handover. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaPeerReset"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/missing-attendance": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The sessions whose attendance is missing, or misses a student */
        get: {
            parameters: {
                query?: {
                    range?: "recent" | "older";
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The sessions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MissingAttendance"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/notices": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The unseen security notices, oldest first (at most 50) */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The unseen notices after the caller’s mark */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SecurityNoticePage"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/notices/seen": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Mark the notices seen up to an ID (clamped to what could have been served) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SecurityNoticesSeenRequest"];
                };
            };
            responses: {
                /** @description Where the caller’s mark now stands */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SecurityNoticesSeen"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/people/same-name": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Who already has this name, asked before creating a person */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SameNameRequest"];
                };
            };
            responses: {
                /** @description At most five people */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SameName"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/people/search": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** A page of the students, parents, teachers or admins, by name */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ListPeopleRequest"];
                };
            };
            responses: {
                /** @description At most 50 people, sorted by name */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PeopleList"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/people/{personId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** One person's page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The person, and their account if they have one */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonPage"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        /** Correct a person's name or gender, from the version last read */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    personId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["UpdatePersonRequest"];
                };
            };
            responses: {
                /** @description The person as saved */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PersonDetails"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/sections": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Every section, with its schedule */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The sections, by name */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SectionList"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        /** Create a section, without a schedule or a teacher yet */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["CreateSectionRequest"];
                };
            };
            responses: {
                /** @description Created */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/sections/{sectionId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** One section's page */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The section, its schedule and its teachers */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SectionPage"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        /** Change a section's name, gender or group link */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["UpdateSectionRequest"];
                };
            };
            responses: {
                /** @description Saved */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/sections/{sectionId}/archive": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Archive a section, for good */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ArchiveSectionRequest"];
                };
            };
            responses: {
                /** @description Archived */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/sections/{sectionId}/class-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A section's extra and cancelled sessions from today on */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The sessions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PlannedClassSessions"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/sections/{sectionId}/past-class-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A section's previous sessions, the latest first */
        get: {
            parameters: {
                query?: {
                    before?: string;
                };
                header?: never;
                path: {
                    sectionId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The sessions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PastClassSessions"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/sections/{sectionId}/schedule": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Replace a section's weekly schedule from a day on */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SectionScheduleRequest"];
                };
            };
            responses: {
                /** @description Saved, or what to accept first */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SectionScheduleResult"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/sections/{sectionId}/teachers/{teacherId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Assign a teacher to a section, after a recent password */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    teacherId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["AssignTeacherRequest"];
                };
            };
            responses: {
                /** @description Saved, or the clashes to accept first */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SectionClashResult"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        /** Remove a teacher from a section, which ends their access at once */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    teacherId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Not assigned, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/settings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The center's phone and group link */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The settings; version 0 when none were saved yet */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CenterSettings"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        /** Save the settings, from the version last read; every admin is notified */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["UpdateCenterSettingsRequest"];
                };
            };
            responses: {
                /** @description The settings as saved */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CenterSettings"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/students": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Create a student without an account, linked to up to four existing parents, in a section or none */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["CreateStudentRequest"];
                };
            };
            responses: {
                /** @description Created */
                201: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Student"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/students/{studentId}/enrollments": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Put a student who is in no section in one, from today or up to 30 days back */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["EnrollmentRequest"];
                };
            };
            responses: {
                /** @description Enrolled */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/students/{studentId}/enrollments/{enrollmentId}/end": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** End an open enrolment; its history stays */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    studentId: string;
                    enrollmentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["EndEnrollmentRequest"];
                };
            };
            responses: {
                /** @description Ended */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/students/{studentId}/enrollments/{enrollmentId}/transfer": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** End an open enrolment and start one in another section on the same day */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    studentId: string;
                    enrollmentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["EnrollmentRequest"];
                };
            };
            responses: {
                /** @description Transferred */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/admin/students/{studentId}/guardians/{guardianId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Link a parent to a student */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    studentId: string;
                    guardianId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Linked, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        /** Unlink a parent from a student, which ends their access at once */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    studentId: string;
                    guardianId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Not linked, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Sign in with a login code and password */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["LoginRequest"];
                };
            };
            responses: {
                /** @description The signed-in user. A new session cookie is set. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CurrentUser"];
                    };
                };
                /** @description The account holds the admin role: a second-factor step was opened and its cookie set. No session yet. */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PendingLogin"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** End the current session and second-factor step (idempotent; always clears both cookies) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Signed out */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/me": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The signed-in user */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The signed-in user */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CurrentUser"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/code": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Use a recovery code (or an enrolment code from a peer reset): every factor and session ends and an enrolment step opens */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["MfaCodeRequest"];
                };
            };
            responses: {
                /** @description An enrolment step was opened and its cookie set. No session yet. */
                202: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaEnrolStep"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/enroll/passkey": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Register the passkey */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["PasskeyRegistrationRequest"];
                };
            };
            responses: {
                /** @description The factor was set up. Either the other factor is still needed, or MFA is now active: then the session cookie is set, the step cookie cleared, and the recovery codes are shown, once. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaEnrolProgress"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/enroll/passkey/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start registering a passkey: the WebAuthn creation options */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The WebAuthn creation options */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyCreationOptions"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/enroll/totp": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start setting up the authenticator app: a new secret, shown once */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The secret and its otpauth URI */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TotpEnrolment"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/enroll/totp/confirm": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Confirm the authenticator app with one of its codes */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["MfaTotpCodeRequest"];
                };
            };
            responses: {
                /** @description The factor was set up. Either the other factor is still needed, or MFA is now active: then the session cookie is set, the step cookie cleared, and the recovery codes are shown, once. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaEnrolProgress"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkey": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Complete the second factor with a passkey */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["PasskeyAssertionRequest"];
                };
            };
            responses: {
                /** @description The second factor was right: the session cookie is set and the step cookie cleared. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaSignedInUser"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/passkey/options": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start a passkey sign-in: a single-use challenge and the allowed credentials */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The WebAuthn request options */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PasskeyRequestOptions"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/mfa/totp": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Complete the second factor with a code from the authenticator app */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["MfaTotpCodeRequest"];
                };
            };
            responses: {
                /** @description The second factor was right: the session cookie is set and the step cookie cleared. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["MfaSignedInUser"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/password": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Change the password (needs a recent re-authentication) */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ChangePasswordRequest"];
                };
            };
            responses: {
                /** @description The signed-in user. A new session cookie is set. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CurrentUser"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/reauth": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Prove the password again before a sensitive action */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ReauthRequest"];
                };
            };
            responses: {
                /** @description The signed-in user. A new session cookie is set. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CurrentUser"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/auth/role": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Switch the active role, rotating the session */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SwitchRoleRequest"];
                };
            };
            responses: {
                /** @description The signed-in user. A new session cookie is set. */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["CurrentUser"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Liveness check */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The API is running */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Health"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/inbox": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The caller's notices, the newest first */
        get: {
            parameters: {
                query?: {
                    before?: string;
                };
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description One page of the inbox */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Inbox"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/inbox/seen": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Mark the notices that were shown */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["InboxSeenRequest"];
                };
            };
            responses: {
                /** @description Whether anything is still new */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["InboxSeen"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/parent/children": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The caller's children, and how to reach the center */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description Every child linked to the caller now */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Children"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/parent/children/{studentId}/history": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** A child's sessions, the newest first */
        get: {
            parameters: {
                query?: {
                    before?: string;
                };
                header?: never;
                path: {
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description One page of the record */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["ChildRecord"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/push/key": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** The key a browser ties its push address to */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The public key */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["PushKey"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/push/subscriptions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Send the pushes of the caller to this phone too */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["PushSubscriptionRequest"];
                };
            };
            responses: {
                /** @description Registered */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        /** Send this phone nothing more */
        delete: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ForgetPhoneRequest"];
                };
            };
            responses: {
                /** @description Nothing goes to this phone for the caller */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reports/error": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Report an error in the web app: closed lists only, no message or stack */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ErrorReport"];
                };
            };
            responses: {
                /** @description Received, or dropped over the limit */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/reports/vitals": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Report one page view's LCP, INP and CLS */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["VitalsReport"];
                };
            };
            responses: {
                /** @description Received, or dropped over the limit */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teacher/class-sessions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Today's sessions, and the earlier ones the teacher can still act on */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The sessions */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["TeacherSessions"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teacher/class-sessions/cancel": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Say that a session of an own section was not held */
        post: {
            parameters: {
                query?: never;
                header?: never;
                path?: never;
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ClassSessionKey"];
                };
            };
            responses: {
                /** @description Cancelled, now or already */
                204: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content?: never;
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** One session, with its students and what was submitted */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The session and its students */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SessionAttendance"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Submit the attendance: the exceptions, and everyone else as present */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SubmitAttendanceRequest"];
                };
            };
            responses: {
                /** @description The session and its students */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SessionAttendance"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance/{studentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        /** Correct one student's status */
        patch: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["CorrectAttendanceRequest"];
                };
            };
            responses: {
                /** @description The session and its students */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["SessionAttendance"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        trace?: never;
    };
    "/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** One student's evaluation in a session */
        get: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody?: never;
            responses: {
                /** @description The student and their evaluation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StudentEvaluation"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        /** Save one student's evaluation in a session */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    sectionId: string;
                    heldOn: string;
                    startsMinute: number | null;
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["SaveEvaluationRequest"];
                };
            };
            responses: {
                /** @description The student and their evaluation */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["StudentEvaluation"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/api/teacher/students/{studentId}/assignment": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Replace a student's next assignment */
        put: {
            parameters: {
                query?: never;
                header?: never;
                path: {
                    studentId: string;
                };
                cookie?: never;
            };
            requestBody: {
                content: {
                    "application/json": components["schemas"]["ReplaceAssignmentRequest"];
                };
            };
            responses: {
                /** @description The current assignment */
                200: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/json": components["schemas"]["Assignment"];
                    };
                };
                /** @description An error, as RFC 9457 problem details */
                default: {
                    headers: {
                        [name: string]: unknown;
                    };
                    content: {
                        "application/problem+json": components["schemas"]["Problem"];
                    };
                };
            };
        };
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
};
export type webhooks = Record<string, never>;
export type components = {
    schemas: {
        AccountSlip: {
            expiresAt: number;
            fullName: string;
            loginCode: string;
            personId: string;
            temporaryPassword: string;
        };
        AddAdminRequest: {
            fullName: string;
            /** @enum {string} */
            gender: "male" | "female";
            personId: string;
        };
        AddClassSessionRequest: {
            endsMinute: number;
            heldOn: string;
            sectionId: string;
            sessionId: string;
            startsMinute: number;
        };
        AdminHome: {
            activeSections: number;
            enrolledStudents: number;
            now: number;
            parents: number;
            studentsWithoutSection: number;
            teachers: number;
            today: {
                closure: string | null;
                day: string;
                sessions: {
                    absent: number;
                    cancelled: boolean;
                    endsMinute: number;
                    sectionId: string;
                    sectionName: string;
                    startsMinute: number;
                    submitted: boolean;
                    teachers: string[];
                }[];
            };
        };
        AdminList: {
            admins: {
                fullName: string;
                personId: string;
                self: boolean;
            }[];
        };
        AdminMembers: {
            admins: {
                fullName: string;
                personId: string;
                reissuable: boolean;
                secondFactor: boolean;
                self: boolean;
                /** @enum {string} */
                status: "active" | "disabled";
            }[];
        };
        AdminSetupCode: {
            enrolmentCode: string;
            enrolmentCodeExpiresAt: number;
        };
        AdminSlip: components["schemas"]["AccountSlip"] & {
            enrolmentCode: string;
            enrolmentCodeExpiresAt: number;
        };
        ArchiveSectionRequest: {
            version: number;
        };
        AssignTeacherRequest: {
            acceptClashes: boolean;
        };
        Assignment: {
            assignmentId: string;
            text: string | null;
        } | null;
        BackupDownloadRequest: {
            key: string;
        };
        CenterSettings: {
            contactPhone: string | null;
            groupLink: string | null;
            version: number;
        };
        ChangePasswordRequest: {
            newPassword: string;
        };
        Child: {
            assignment: {
                givenAt: number;
                text: string | null;
            } | null;
            fullName: string;
            /** @enum {string} */
            gender: "male" | "female";
            last: components["schemas"]["RecordEntry"] | null;
            next: {
                endsMinute: number;
                heldOn: string;
                sectionName: string;
                startsMinute: number;
            } | null;
            section: {
                groupLink: string | null;
                name: string;
            } | null;
            studentId: string;
        };
        ChildRecord: {
            next: string | null;
            sessions: components["schemas"]["RecordEntry"][];
        };
        Children: {
            center: {
                contactPhone: string | null;
                groupLink: string | null;
            };
            children: components["schemas"]["Child"][];
        };
        ClassSessionKey: {
            heldOn: string;
            sectionId: string;
            startsMinute: number;
        };
        ClosureResult: {
            saved: boolean;
            submittedOn: string | null;
        };
        Closures: {
            closures: {
                closureId: string;
                endsOn: string;
                label: string;
                startsOn: string;
            }[];
        };
        CorrectAttendanceRequest: {
            removesEvaluation?: number;
            /** @enum {string} */
            status: "present" | "absent" | "late" | "excused";
            version: number | null;
        };
        CreateAccountRequest: {
            fullName: string;
            /** @enum {string} */
            gender: "male" | "female";
            personId: string;
            roles: ("teacher" | "parent")[];
        };
        CreateClosureRequest: {
            closureId: string;
            endsOn: string;
            label: string;
            startsOn: string;
        };
        CreateSectionRequest: {
            /** @enum {string} */
            gender: "male" | "female";
            groupLink: string | null;
            name: string;
            sectionId: string;
        };
        CreateStudentRequest: {
            enrollment?: {
                sectionId: string;
                startsOn: string;
            };
            fullName: string;
            /** @enum {string} */
            gender: "male" | "female";
            guardianIds?: string[];
            personId: string;
        };
        CurrentUser: {
            /** @enum {string} */
            activeRole: "admin" | "teacher" | "parent" | "student";
            fullName: string | null;
            /** @enum {string|null} */
            gender: "male" | "female" | null;
            mustChangePassword: boolean;
            personId: string;
            roles: ("admin" | "teacher" | "parent" | "student")[];
        };
        EndEnrollmentRequest: {
            endsOn: string;
        };
        EnrollmentRequest: {
            enrollmentId: string;
            sectionId: string;
            startsOn: string;
        };
        ErrorReport: {
            /** @enum {string} */
            area: "start" | "login" | "step" | "student" | "teacher" | "parent" | "admin";
            /** @enum {string} */
            kind: "render" | "uncaught" | "rejection" | "chunk" | "network";
            /** @enum {string} */
            name: "TypeError" | "ReferenceError" | "RangeError" | "SyntaxError" | "ChunkLoadError" | "other";
            release: string | null;
        };
        ForgetPhoneRequest: {
            endpoint: string;
        };
        Health: {
            /** @enum {string} */
            status: "ok";
        };
        Inbox: {
            next: string | null;
            notices: {
                at: number;
                heldOn: string;
                /** @enum {string} */
                kind: "present" | "late" | "absent" | "excused" | "corrected_present" | "corrected_late" | "corrected_absent" | "corrected_excused" | "evaluation";
                noticeId: string;
                sectionName: string;
                seen: boolean;
                startsMinute: number;
                /** @enum {string} */
                studentGender: "male" | "female";
                studentId: string;
                studentName: string;
            }[];
            unseen: boolean;
        };
        InboxSeen: {
            unseen: boolean;
        };
        InboxSeenRequest: {
            noticeIds: string[];
        };
        LatestBackup: {
            latest: {
                fileName: string;
                key: string;
                sizeBytes: number;
                takenAt: number;
            } | null;
            stale: boolean;
        };
        ListPeopleRequest: {
            awaitingFirstSignIn: boolean;
            /** @enum {string} */
            list: "students" | "parents" | "teachers" | "admins";
            offset: number;
            search: string;
            withoutGuardian?: boolean;
            withoutPush?: boolean;
            withoutSection?: boolean;
        };
        LoginRequest: {
            code: string;
            password: string;
        };
        MfaCodeRequest: {
            code: string;
        };
        MfaEnrolProgress: {
            remaining: ("totp" | "passkey")[];
            /** @enum {string} */
            stage: "enroll";
        } | {
            recoveryCodes: string[];
            /** @enum {string} */
            stage: "complete";
            user: components["schemas"]["MfaSignedInUser"];
        };
        MfaEnrolStep: {
            factors: ("totp" | "passkey")[];
            /** @enum {string} */
            stage: "enroll";
        };
        MfaPeerReset: {
            enrolmentCode: string;
            expiresAt: number;
        };
        MfaPeerResetRequest: {
            personId: string;
        };
        MfaSignedInUser: {
            /** @enum {string} */
            activeRole: "admin" | "teacher" | "parent" | "student";
            fullName: string | null;
            /** @enum {string|null} */
            gender: "male" | "female" | null;
            mustChangePassword: boolean;
            personId: string;
            roles: ("admin" | "teacher" | "parent" | "student")[];
        };
        MfaTotpCodeRequest: {
            code: string;
        };
        MissingAttendance: {
            older: number;
            sessions: {
                endsMinute: number;
                heldOn: string;
                sectionId: string;
                sectionName: string;
                startsMinute: number;
                withoutStatus: number;
            }[];
        };
        PasskeyAssertionRequest: {
            credential: {
                /** @enum {string|null} */
                authenticatorAttachment?: "platform" | "cross-platform" | null;
                clientExtensionResults?: Record<string, never>;
                id: string;
                rawId: string;
                response: {
                    authenticatorData: string;
                    clientDataJSON: string;
                    signature: string;
                    userHandle?: string | null;
                };
                /** @enum {string} */
                type: "public-key";
            };
        };
        PasskeyCreationOptions: {
            /** @enum {string} */
            attestation: "none";
            authenticatorSelection: {
                /** @enum {string} */
                residentKey: "discouraged";
                /** @enum {string} */
                userVerification: "required";
            };
            challenge: string;
            excludeCredentials: {
                id: string;
                transports?: ("ble" | "cable" | "hybrid" | "internal" | "nfc" | "smart-card" | "usb")[];
                /** @enum {string} */
                type: "public-key";
            }[];
            pubKeyCredParams: {
                alg: number;
                /** @enum {string} */
                type: "public-key";
            }[];
            rp: {
                id: string;
                name: string;
            };
            timeout: number;
            user: {
                displayName: string;
                id: string;
                name: string;
            };
        };
        PasskeyRegistrationRequest: {
            credential: {
                /** @enum {string|null} */
                authenticatorAttachment?: "platform" | "cross-platform" | null;
                clientExtensionResults?: Record<string, never>;
                id: string;
                rawId: string;
                response: {
                    attestationObject: string;
                    authenticatorData?: string;
                    clientDataJSON: string;
                    publicKey?: string;
                    publicKeyAlgorithm?: number;
                    transports?: ("ble" | "cable" | "hybrid" | "internal" | "nfc" | "smart-card" | "usb")[];
                };
                /** @enum {string} */
                type: "public-key";
            };
        };
        PasskeyRequestOptions: {
            allowCredentials: {
                id: string;
                transports?: ("ble" | "cable" | "hybrid" | "internal" | "nfc" | "smart-card" | "usb")[];
                /** @enum {string} */
                type: "public-key";
            }[];
            challenge: string;
            rpId: string;
            timeout: number;
            /** @enum {string} */
            userVerification: "required";
        };
        PastClassSessions: {
            older: string | null;
            sectionName: string;
            sessions: {
                absent: number;
                endsMinute: number;
                excused: number;
                heldOn: string;
                late: number;
                missing: boolean;
                startsMinute: number;
                /** @enum {string} */
                state: "open" | "submitted" | "cancelled";
                students: number;
                withoutStatus: number;
            }[];
        };
        PendingLogin: {
            factors: ("totp" | "passkey" | "code")[];
            /** @enum {string} */
            stage: "verify" | "enroll";
        };
        PeopleList: {
            awaitingFirstSignIn: number;
            people: {
                account: {
                    awaitingFirstSignIn: boolean;
                    /** @enum {string} */
                    status: "active" | "disabled";
                    withoutPush: boolean;
                } | null;
                children: string[];
                fullName: string;
                personId: string;
                section: string | null;
            }[];
            total: number;
            withoutPush: number;
        };
        PersonDetails: {
            fullName: string;
            /** @enum {string} */
            gender: "male" | "female";
            version: number;
        };
        PersonPage: {
            account: {
                awaitingFirstSignIn: boolean;
                loginCode: string | null;
                push: boolean | null;
                roles: ("admin" | "teacher" | "parent" | "student")[];
                /** @enum {string} */
                status: "active" | "disabled";
            } | null;
            children: {
                fullName: string;
                personId: string;
            }[];
            enrollments: {
                endsOn: string | null;
                enrollmentId: string;
                sectionId: string;
                sectionName: string;
                startsOn: string;
            }[];
            fullName: string;
            /** @enum {string} */
            gender: "male" | "female";
            guardians: {
                fullName: string;
                personId: string;
            }[];
            personId: string;
            student: boolean;
            version: number;
        };
        PlannedClassSessions: {
            sessions: {
                cancelled: boolean;
                endsMinute: number;
                extra: boolean;
                heldOn: string;
                startsMinute: number;
            }[];
        };
        Problem: {
            code: string;
            issues?: {
                code: string;
                path: string;
            }[];
            requestId: string;
            status: number;
            title: string;
            /** @enum {string} */
            type: "about:blank";
        };
        PushKey: {
            publicKey: string;
        };
        PushSubscriptionRequest: {
            endpoint: string;
            publicKey: string;
        };
        ReauthRequest: {
            password: string;
        };
        RecordEntry: {
            evaluation: {
                behavior: number | null;
                memorization: number | null;
                note: string | null;
                noteUnavailable: boolean;
                tajweed: number | null;
            } | null;
            heldOn: string;
            sectionName: string;
            sessionId: string;
            startsMinute: number;
            /** @enum {string} */
            status: "present" | "absent" | "late" | "excused";
        };
        ReplaceAssignmentRequest: {
            assignmentId: string;
            replaces: string | null;
            text: string;
        };
        SameName: {
            people: {
                children: string[];
                fullName: string;
                personId: string;
                roles: ("admin" | "teacher" | "parent" | "student")[];
                student: boolean;
            }[];
        };
        SameNameRequest: {
            fullName: string;
        };
        SaveEvaluationRequest: {
            behavior: number | null;
            memorization: number | null;
            note: string | null;
            tajweed: number | null;
            version: number | null;
        };
        SectionClashResult: {
            clashes: {
                endsMinute: number;
                sectionName: string;
                startsMinute: number;
                teacherId: string;
                teacherName: string;
                weekday: number;
            }[];
            saved: boolean;
        };
        SectionList: {
            sections: {
                /** @enum {string} */
                gender: "male" | "female";
                name: string;
                sectionId: string;
                /** @enum {string} */
                status: "active" | "archived";
                students: number;
                teachers: number;
                timetable: {
                    current: {
                        endsMinute: number;
                        startsMinute: number;
                        weekday: number;
                    }[];
                    earliestStart: string;
                    upcoming: {
                        from: string;
                        slots: {
                            endsMinute: number;
                            startsMinute: number;
                            weekday: number;
                        }[];
                    } | null;
                };
            }[];
        };
        SectionPage: {
            /** @enum {string} */
            gender: "male" | "female";
            groupLink: string | null;
            name: string;
            sectionId: string;
            /** @enum {string} */
            status: "active" | "archived";
            students: {
                endsOn: string | null;
                fullName: string;
                personId: string;
                startsOn: string;
            }[];
            teachers: {
                fullName: string;
                personId: string;
            }[];
            timetable: {
                current: {
                    endsMinute: number;
                    startsMinute: number;
                    weekday: number;
                }[];
                earliestStart: string;
                upcoming: {
                    from: string;
                    slots: {
                        endsMinute: number;
                        startsMinute: number;
                        weekday: number;
                    }[];
                } | null;
            };
            version: number;
        };
        SectionScheduleRequest: {
            acceptClashes: boolean;
            acceptVoided?: boolean;
            from: string;
            slots: {
                endsMinute: number;
                startsMinute: number;
                weekday: number;
            }[];
            version: number;
        };
        SectionScheduleResult: {
            clashes: {
                endsMinute: number;
                sectionName: string;
                startsMinute: number;
                teacherId: string;
                teacherName: string;
                weekday: number;
            }[];
            saved: boolean;
            voided: {
                heldOn: string;
                instead: number[];
                startsMinute: number;
            }[];
        };
        SecurityNoticePage: {
            more: boolean;
            notices: ({
                /** @enum {string} */
                action: "admin.added";
                actorId: string | null;
                details: {
                    /** @enum {string} */
                    person: "new" | "existing";
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "admin.reissued";
                actorId: string | null;
                details: Record<string, never>;
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "admin.removed";
                actorId: string | null;
                details: Record<string, never>;
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "admin.disabled";
                actorId: string | null;
                details: Record<string, never>;
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "admin.enabled";
                actorId: string | null;
                details: Record<string, never>;
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "admin.renamed";
                actorId: string | null;
                details: Record<string, never>;
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "admin.roles_changed";
                actorId: string | null;
                details: {
                    /** @enum {string} */
                    change: "granted" | "revoked";
                    /** @enum {string} */
                    role: "admin" | "teacher" | "parent" | "student";
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "account.failure_pattern";
                actorId: string | null;
                details: {
                    windowFailures: number;
                    windowStartedAt: number;
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "mfa.login_totp";
                actorId: string | null;
                details: Record<string, never>;
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "mfa.reset_by_peer";
                actorId: string | null;
                details: Record<string, never>;
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "mfa.break_glass";
                actorId: string | null;
                details: {
                    /** @enum {string} */
                    origin: "maintenance";
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "mfa.cleared_after_restore";
                actorId: string | null;
                details: {
                    /** @enum {string} */
                    origin: "data-fix";
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "mfa.enrolled";
                actorId: string | null;
                details: {
                    passkeys: number;
                    totp: boolean;
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "mfa.recovery_used";
                actorId: string | null;
                details: {
                    /** @enum {string} */
                    kind: "recovery" | "enrolment";
                    remaining: number;
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "mfa.failure_pattern";
                actorId: string | null;
                details: {
                    /** @enum {string} */
                    factor: "totp" | "code";
                    windowFailures: number;
                    windowStartedAt: number;
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "backup.downloaded";
                actorId: string | null;
                details: {
                    bytes: number;
                    sha256: string;
                    takenAt: number;
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "settings.updated";
                actorId: string | null;
                details: {
                    fields: ("contactPhone" | "groupLink")[];
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "service.errors";
                actorId: string | null;
                details: {
                    appErrors: number;
                    errors: number;
                    windowMinutes: number;
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | {
                /** @enum {string} */
                action: "service.alert";
                actorId: string | null;
                details: {
                    /** @enum {string} */
                    kind: "backup_missing" | "audit_digest" | "erasure_ledger" | "alerting";
                };
                id: number;
                occurredAt: number;
                subjectId: string;
            } | components["schemas"]["UnreadableSecurityNotice"])[];
        };
        SecurityNoticesSeen: {
            seenUpTo: number;
        };
        SecurityNoticesSeenRequest: {
            upToId: number;
        };
        SessionAttendance: {
            closesAt: number;
            endsMinute: number;
            heldOn: string;
            now: number;
            opensAt: number;
            rosterHash: string | null;
            sectionId: string;
            sectionName: string;
            startsMinute: number;
            /** @enum {string} */
            state: "open" | "submitted" | "cancelled";
            students: {
                evaluationVersion: number | null;
                fullName: string;
                /** @enum {string|null} */
                status: "present" | "absent" | "late" | "excused" | null;
                studentId: string;
                version: number | null;
            }[];
            submittedAt: number | null;
        };
        Student: {
            fullName: string;
            personId: string;
        };
        StudentEvaluation: {
            assignable: boolean;
            assignment: components["schemas"]["Assignment"];
            evaluation: {
                behavior: number | null;
                memorization: number | null;
                note: string | null;
                noteUnavailable: boolean;
                tajweed: number | null;
                version: number;
            } | null;
            fullName: string;
            /** @enum {string} */
            status: "present" | "absent" | "late" | "excused";
            studentId: string;
        };
        SubmitAttendanceRequest: {
            exceptions: {
                /** @enum {string} */
                status: "absent" | "late" | "excused";
                studentId: string;
            }[];
            rosterHash: string;
        };
        SwitchRoleRequest: {
            /** @enum {string} */
            role: "admin" | "teacher" | "parent" | "student";
        };
        TeacherSessions: {
            closure: string | null;
            day: string;
            now: number;
            pending: {
                closesAt: number;
                endsMinute: number;
                heldOn: string;
                opensAt: number;
                sectionId: string;
                sectionName: string;
                startsMinute: number;
                /** @enum {string} */
                state: "open" | "submitted" | "cancelled";
                students: number;
            }[];
            sent: {
                closesAt: number;
                endsMinute: number;
                heldOn: string;
                opensAt: number;
                sectionId: string;
                sectionName: string;
                startsMinute: number;
                /** @enum {string} */
                state: "open" | "submitted" | "cancelled";
                students: number;
            }[];
            today: {
                closesAt: number;
                endsMinute: number;
                heldOn: string;
                opensAt: number;
                sectionId: string;
                sectionName: string;
                startsMinute: number;
                /** @enum {string} */
                state: "open" | "submitted" | "cancelled";
                students: number;
            }[];
        };
        TotpEnrolment: {
            secret: string;
            uri: string;
        };
        UnreadableSecurityNotice: {
            /** @enum {string} */
            action: "admin.added" | "admin.reissued" | "admin.removed" | "admin.disabled" | "admin.enabled" | "admin.renamed" | "admin.roles_changed" | "account.failure_pattern" | "mfa.login_totp" | "mfa.reset_by_peer" | "mfa.break_glass" | "mfa.cleared_after_restore" | "mfa.enrolled" | "mfa.recovery_used" | "mfa.failure_pattern" | "backup.downloaded" | "settings.updated" | "service.errors" | "service.alert";
            actorId: string | null;
            details: null;
            id: number;
            occurredAt: number;
            subjectId: string;
        };
        UpdateCenterSettingsRequest: {
            contactPhone: string | null;
            groupLink: string | null;
            version: number;
        };
        UpdatePersonRequest: {
            fullName: string;
            /** @enum {string} */
            gender: "male" | "female";
            version: number;
        };
        UpdateSectionRequest: {
            /** @enum {string} */
            gender: "male" | "female";
            groupLink: string | null;
            name: string;
            version: number;
        };
        VitalsReport: {
            /** @enum {string} */
            area: "start" | "login" | "step" | "student" | "teacher" | "parent" | "admin";
            clsMilli?: number;
            /** @enum {string} */
            device: "phone" | "other";
            inpMs?: number;
            lcpMs?: number;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
};
export type $defs = Record<string, never>;
export type operations = Record<string, never>;
