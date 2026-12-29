# PRD: Dar Al-Waqar, version 1

## Context

A single, relatively small Quran memorization center (~100 students and teachers, boys and male teachers only for now). The center is organized into **sections** (شعب). Accounts are issued by the center; there is no self-signup.

Version 1 is a **management system**: attendance, daily evaluation, communication with parents, exams and certificates. Detailed memorization tracking is deliberately left for later (see the Later list below).

## Data-protection gate (before any real personal data, D-067)

- **Data protection:** the system stores minors' personal data in Jordan. Research the applicable law (the Jordanian Personal Data Protection Law) and decide with the center:
  - the privacy notice;
  - guardian consent;
  - which personal data is collected;
  - how long data is kept and how it is deleted.
    The outcome is recorded in DECISIONS.md.

## Roles

| Role    | Who                                      | Device focus                            |
| ------- | ---------------------------------------- | --------------------------------------- |
| admin   | Center management                        | One layout for phone and laptop (D-116) |
| teacher | Runs one or more sections; also examines | Phone                                   |
| parent  | Guardian of one or more students         | Phone                                   |
| student | Read-only view of their own information  | Phone                                   |

A user may hold more than one role (e.g., a teacher who is also a parent) and switches between them.

## Version 1 capabilities

The first release leaves out exams, certificates, reports, broadcasts and the student's screens. They follow as updates (D-116).

### Admin

- **Center settings:** contact phone and group link.
- **Sections:** create, edit and archive sections; set the weekly schedule; assign teachers.
- **People:**
  - Create teachers, students and parents, and link parents to students.
  - Issue accounts and print credential slips.
  - Reset passwords and disable accounts.
- **Enrollment:** enroll students and transfer them between sections, keeping the history.
- **Exams:** see nominations, schedule exams, assign the examining teacher, and publish results. A passing result issues a certificate automatically.
- **Reports:** attendance and evaluation reports per center, section and student over a date range, with export.
- **Broadcasts:** in-app and push messages to all parents, all teachers, or one section's parents.

### Teacher

- **Attendance:** every student counts as **present by default**, but no box is pre-filled. The teacher taps only the exceptions and chooses absent, late or excused. An empty box means present. Before submitting, the teacher confirms a short summary (e.g., «2 غائب، 1 متأخر — إرسال؟»). Submitting notifies parents. A correction notifies them again (see Notifications).
- **Daily evaluation:** per student per session, grade memorization, tajweed and behavior (ممتاز، جيد جدًا، جيد، يحتاج متابعة; D-119), with an optional short note.
- **Next assignment:** a short free-text assignment per student (e.g., «حفظ سورة الملك»), shown to the parent and the student.
- **Exams:** nominate students for an exam level, and grade the exams assigned to them.
- **Corrections:** a teacher may edit their own records for 48 hours (D-116). After it closes, only an admin can. Every edit is traceable.

### Parent

- **Children:** switch between linked children.
- **Notifications:** attendance and evaluations arrive as notifications.
- **History:** attendance and evaluation history, the teacher's notes, and the next assignment.
- **Contact:** the section's or center's phone and group link, one tap away.
- **Exams:** exam results and downloadable certificates.

### Student

- Next assignment and the teacher's latest note.
- Exam results.

## Notifications

- Every user has an in-app inbox. Push notifications are delivered through the installed PWA.
- Absent, late, excused and corrections are pushed at once, an evaluation after 10 to 15 minutes. Present is shown in the app only, and so is anything entered or corrected more than 48 hours after the class. The lock screen shows one fixed text without a name (D-119).
- **Known risk:** on iPhone, push works only after the user adds the app to their home screen. Version 1 therefore includes:
  - first-login guidance for installing the app and enabling notifications;
  - an admin view showing who has notifications enabled.

## Quality requirements

These are defined in ARCHITECTURE.md: security, performance budgets, accessibility (WCAG 2.2 AA), and cost (around $5/month at current scale: one Workers Paid plan for staging and production (D-092), plus about $1/month for a domain once bought).

## Later (designed for, not built)

- Memorization tracking (surah/ayah positions), a progress map and khatma completion.
- Voice notes on evaluations.
- Exam-eligibility suggestions.
- Roster import from a file.
- Girls' sections with separation rules.
- Multiple centers.
- Offline mode and native apps.

## Open questions

- **Exam levels** and the passing score for each.
- **Examiners:** may a teacher examine students from their own section?
- **Certificates:** design and wording, and whether a public verification link is wanted.
