# Domain

This document defines the core entities, their relationships and the rules that must always hold. The concrete schema (tables, columns, indexes) is designed in the tickets.

## Entities

- **User:** a person who can log in. A user holds one or more roles: admin, teacher, parent, student. Accounts are issued by the center and identified by a center-issued login code.
- **Student:** a child enrolled at the center. May or may not have their own user account. Linked to one or more parents (guardians).
- **Section (شعبة):** the only unit of organization below the center. Has a weekly schedule, a gender, an optional group link and its teachers (none at first).
- **Center settings:** the center's own phone and group link, one record. Both may be empty. Every change notifies all admins.
- **Enrollment:** a student's membership in a section over a date range: its first day counts, its end is the first day after it. A range of no days closes a mistake.
- **Closure:** days on which the center has no classes, with a label that names nobody. Both its first and its last day belong to it.
- **Session:** a meeting of one section on one date, from one time to another. It follows from the section's schedule and the closures; something is stored only when it is cancelled, added as an extra one, or has its attendance (D-132).
- **Attendance:** one status per student per session: present, late, absent or excused. It is submitted once, for everyone in the section on that day; its teacher can do so from the start until 48 hours after the end (D-134).
- **Evaluation:** one per student per session. Holds grades for memorization, tajweed and behavior, each optional, and an optional note; one of the four is needed (D-137).
- **Grades (D-119):** four words, ممتاز، جيد جدًا، جيد، يحتاج متابعة.
- **Assignment:** the student's current next assignment, as short free text. Replacing it keeps the previous one in the history.
- **Exam:** a nomination for an exam level, then scheduling with an examining teacher, then a result, then a certificate if the student passed.
- **Notification:** one line in a parent's inbox: something is new about one of their children in one session, a status, a corrected status or an evaluation. It names the child, the section and the class, and holds no grade and no text (D-139).
- **Phone (push subscription, D-143):** an address at Apple's, Google's or Mozilla's push service that reaches the app on one phone. It belongs to whoever is signed in there, at most five to a person, and ends with a new password, a disabled account or a sign-out. A push carries no content, so the phone shows one fixed text.
- **Audit entry:** a record of a sensitive action. Append-only. Its subject is a person, a section, a closure, the center's settings, or for the system's own notices a component, a part of the system with a fixed ID (D-109). A nightly digest chain over the log shows a rewritten old entry.
- **Admin second factor (D-098):** an admin's MFA state (`active`, `recovering` or `awaiting_first_enrolment`), their passkeys and TOTP authenticator, their recovery or enrolment codes, their short-lived sign-in steps, and their notice mark (the last security notice they have seen).

## Invariants

- A student has at most one active enrollment at any time, and their ranges never overlap. An enrollment is only ever ended, never rewritten. A section with an open one cannot be archived (D-129). Reports attribute records to the section the student was in on that date.
- Attendance and evaluation exist only for students enrolled in the session's section on that date, and an evaluation only while its student is present or late (D-137).
- A student's next assignment is seen and replaced by the teachers of the section the student is in now, not by those they had before (D-137).
- A teacher acts only on sections assigned to them. A parent sees only linked students. A student sees only themselves.
- Only someone with an active account and the parent role can be linked to a student as a parent, and the role cannot be taken away while a link exists. A disabled parent keeps the link but cannot sign in. Unlinking ends the access at once (D-126), and removes that child's notices from the parent's inbox (D-139).
- Notes and assignments about a child are stored encrypted, and read only by the section's teachers, admins and the child's current guardians (D-119).
- A record can be corrected by its teacher only within the correction window (48 hours, D-116). After that, only an admin can correct it. Every correction is audited.
- A section's schedule changes from tomorrow at the earliest (its first one may start today), and hours that were in force are only ended, so a past week always reads the same. The meetings of one section never overlap. One teacher in two sections at one time is allowed once the admin accepts it (D-128).
- Closures never share a day, and none lies over a session that has its attendance. A session with attendance cannot be cancelled and keeps its hours, whatever the schedule becomes (D-132).
- A student's enrolment never ends on or before a day they have attendance (D-134).
- An extra session never meets another session of its section, a cancelled one included, and a new schedule never meets an extra session. A cancellation can be undone while the session's time is still free, in the schedule and outside a closure (D-132).
- Only someone with an active account and the teacher role can be assigned to a section, and the role cannot be taken away while they teach. Removing the assignment ends the access at once (D-128).
- An archived section has no teachers and no schedule from the next day on. It stays readable, cannot be changed or reopened, and gives its name back; active names are unique (D-128). Only its past sessions can still be marked as not held, or that undone (D-135).
- Sections are archived, never deleted. A person's data can be anonymised or hard-deleted under the retention policy (D-070). Audit and history records reference people by ID only, never by copied personal data, so neither operation breaks audit integrity or leaves personal data in the history.
- A certificate exists only for a published, passing exam result, and cannot be changed after it is issued.
- An admin's MFA becomes `active` only with both a passkey and a TOTP authenticator (guarded in SQL at activation), and factors are removed only by a recovery, a peer reset or the break-glass command, each of which leaves `active` in the same batch, or together with the admin role (D-127). `awaiting_first_enrolment` is written only by the maintenance commands and opens enrolment only while the forced password change is still owed. Codes are single use; an enrolment code expires after 72 hours. A sign-in step never grants a session by itself. A notice mark only moves forward.
- Every user and every section has a gender. Version 1 does not enforce gender rules, so girls' sections can be added later as a rule rather than a redesign.
