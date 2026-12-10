// Every user-facing string of the app, in one place (CLAUDE.md conventions, T0.7 design V2/V3).
// Copy uses neutral address (D-091). Strings marked "provisional" were not in the approved design
// and wait for the maintainer's approval in the batch report.
import {
  assertNever,
  DIGIT_RUN_LENGTH,
  LOGIN_CODE_LENGTH,
  PASSWORD_ISSUE_CODES,
  PASSWORD_LIMITS,
  type PasswordIssueCode,
  PROBLEM_CODES,
  type ProblemCode,
  type Role,
} from '@dar-alwaqar/shared';

export const strings = {
  appName: 'دار الوقار',
  login: {
    title: 'تسجيل الدخول',
    code: 'رمز الدخول',
    password: 'كلمة المرور',
    showPassword: 'إظهار كلمة المرور', // provisional
    hidePassword: 'إخفاء كلمة المرور', // provisional
    submit: 'دخول',
    submitting: 'جارٍ الدخول…',
    help: 'نسيت رمز الدخول أو كلمة المرور؟ يُرجى التواصل مع إدارة المركز.',
    codeLength: `رمز الدخول ${LOGIN_CODE_LENGTH} أرقام`,
    throttled: 'محاولات خاطئة كثيرة. يُرجى المحاولة بعد:',
    throttleOver: 'يمكنك المحاولة الآن',
  },
  passwordChange: {
    title: 'كلمة مرور جديدة', // provisional: the design's heading was not in neutral address
    intro: 'كلمة المرور الحالية مؤقتة. يُرجى اختيار كلمة مرور خاصة بك.',
    newPassword: 'كلمة المرور الجديدة', // provisional
    confirm: 'تأكيد كلمة المرور', // provisional
    submit: 'حفظ والمتابعة',
    submitting: 'جارٍ الحفظ…', // provisional
    ruleLength: `${PASSWORD_LIMITS.minCodePoints} أحرف على الأقل`,
    ruleCommon: 'غير شائعة',
    ruleContext: `لا تحتوي رمز الدخول أو اسمك أو اسم المركز أو ${DIGIT_RUN_LENGTH} أرقام متتالية أو متكررة`,
    mismatch: 'كلمتا المرور غير متطابقتين. يُرجى إعادة كتابتها.',
    reauthPrompt: 'يُرجى إدخال كلمة المرور المؤقتة مرة أخرى',
    reauthWrong: 'كلمة المرور المؤقتة غير صحيحة.',
    reauthField: 'كلمة المرور المؤقتة', // provisional
    reauthSubmit: 'متابعة', // provisional
    rules: 'شروط كلمة المرور', // provisional
    ruleMet: 'محقق', // provisional: the screen-reader state of a checklist line
    ruleFailed: 'غير محقق', // provisional
    signOut: 'تسجيل الخروج', // provisional
    done: 'تم تغيير كلمة المرور',
  },
  errors: {
    invalidCredentials: 'رمز الدخول أو كلمة المرور غير صحيحة.',
    busy: 'الخدمة مشغولة، يُرجى المحاولة بعد لحظات.',
    adminUnavailable: 'دخول حسابات الإدارة غير متاح حالياً.',
    unexpected: 'حدث خطأ غير متوقع.',
    reference: 'رقم المرجع:',
    offline: 'تعذّر الاتصال. يُرجى التحقّق من الاتصال بالإنترنت.',
    sessionEnded: 'انتهت الجلسة، يُرجى تسجيل الدخول من جديد.',
    // provisional: codes the approved design gives no wording for.
    forbidden: 'هذا الإجراء غير مسموح.',
    tooManyAttempts: 'محاولات كثيرة. يُرجى المحاولة لاحقاً.',
    notFound: 'لم يُعثر على المطلوب.',
    tooLarge: 'البيانات المرسلة أكبر من المسموح.',
    badRequest: 'تعذّر قبول الطلب. يُرجى تحديث الصفحة والمحاولة مرة أخرى.',
    retry: 'إعادة المحاولة',
  },
  passwordIssues: {
    // provisional: the design names the rules but not the refusal sentences.
    tooShort: `كلمة المرور أقصر من ${PASSWORD_LIMITS.minCodePoints} أحرف.`,
    tooLong: 'كلمة المرور أطول من المسموح.',
    common: 'كلمة المرور شائعة وسهلة التخمين.',
    rejected: 'كلمة المرور غير مقبولة.',
    containsContext: `كلمة المرور تحتوي رمز الدخول أو اسمك أو اسم المركز أو ${DIGIT_RUN_LENGTH} أرقام متتالية أو متكررة.`,
  },
  errorScreen: {
    title: 'تعذّر تحميل الصفحة',
    body: 'يُرجى التحقّق من الاتصال ثم المحاولة مرة أخرى.',
  },
  shell: {
    loading: 'جارٍ التحميل…', // provisional: the skeleton's screen-reader text
    navigation: 'التنقّل', // provisional: the tab bar's and the rail's name
    notifications: 'الإشعارات', // provisional: the bell's name
    notificationsEmpty: 'ستظهر هنا الإشعارات.', // provisional
    account: 'الحساب', // provisional: the avatar's name and the account sheet's title
    changeRole: 'تبديل الدور', // provisional: the role chip's name, before the current role
    switchTo: 'التبديل إلى',
    roleSwitchDenied: 'لا يمكنك التبديل إلى هذا الدور.',
    signOut: 'تسجيل الخروج',
    signOutConfirm: 'تسجيل الخروج؟',
    signOutHint: 'يلزم رمز الدخول وكلمة المرور للعودة.',
    signOutFailed: 'تعذّر تسجيل الخروج. يُرجى التحقّق من الاتصال والمحاولة مرة أخرى.', // provisional
    cancel: 'إلغاء',
    close: 'إغلاق',
    more: 'المزيد',
  },
  tabs: {
    home: 'الرئيسية',
    record: 'السجل',
    results: 'النتائج',
    contact: 'التواصل',
    sessions: 'الحصص',
    exams: 'الاختبارات',
    sections: 'الشعب',
    people: 'الأشخاص',
    reports: 'التقارير',
    announcements: 'الإعلانات',
    settings: 'الإعدادات',
  },
  empty: {
    // provisional, except studentHome (design §5.3) and teacherSessions (the approved mockup).
    studentHome: 'ستظهر هنا واجبات الطالب.',
    results: 'ستظهر هنا نتائج الاختبارات والشهادات.',
    parentHome: 'ستظهر هنا واجبات الأبناء وآخر حضورهم.',
    record: 'سيظهر هنا سجل الحفظ والحضور.',
    contact: 'ستظهر هنا طرق التواصل مع المركز.',
    teacherSessions: 'ستظهر هنا حصص شعبتك حسب الجدول.',
    exams: 'ستظهر هنا الاختبارات.',
    adminHome: 'ستظهر هنا نظرة عامة على المركز.',
    sections: 'ستظهر هنا الشعب.',
    people: 'سيظهر هنا الطلاب والمعلّمون وأولياء الأمور.',
    reports: 'ستظهر هنا التقارير.',
    announcements: 'ستظهر هنا الإعلانات.',
    settings: 'ستظهر هنا إعدادات المركز.',
  },
  pwa: {
    // The design's notice (V8); a new version takes over at the next in-app navigation.
    updateReady: 'يتوفّر تحديث',
  },
  install: {
    // The card's title and line (design V10 and the approved mockup).
    title: 'تثبيت التطبيق لتصلك الإشعارات',
    lead: 'إضافته إلى الشاشة الرئيسية تستغرق لحظات.',
    close: 'إغلاق',
    install: 'تثبيت', // provisional: the button that opens the browser's install prompt
    steps: 'خطوات التثبيت', // provisional: the steps list's name
    // provisional: the design names the steps (V7) but not their wording.
    iosSteps: [
      'اضغط «مشاركة» في شريط المتصفّح، أو «…» ثم «مشاركة».',
      'اختر «إضافة إلى الشاشة الرئيسية».',
      'افتح التطبيق من الشاشة الرئيسية.',
    ],
    // provisional: Android browsers without an install prompt (V7).
    manualSteps: [
      'افتح قائمة المتصفّح.',
      'اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».',
      'افتح التطبيق من الشاشة الرئيسية.',
    ],
    // Design V10: on iOS only, the installed app keeps its own sign-in (D-035).
    iosRelogin: 'يلزم تسجيل الدخول مرة أخرى داخل التطبيق المثبّت.',
    iosCredentials: 'يلزم رمز الدخول وكلمة المرور للعودة.',
    inApp: 'يُرجى فتح الرابط في Safari أو Chrome.',
  },
  roles: {
    // provisional: neutral labels for the role chip and the role sheet.
    admin: 'الإدارة',
    teacher: 'التدريس',
    parent: 'ولي الأمر',
    student: 'الطالب',
  } satisfies Record<Role, string>,
} as const;

/** What the screen does with a problem code: the generic message for each (design V2). */
export function problemMessage(code: ProblemCode): string {
  switch (code) {
    case 'invalid_credentials':
      return strings.errors.invalidCredentials;
    case 'service_busy':
      return strings.errors.busy;
    case 'admin_login_unavailable':
      return strings.errors.adminUnavailable;
    case 'unauthenticated':
      return strings.errors.sessionEnded;
    case 'too_many_attempts':
      return strings.errors.tooManyAttempts;
    case 'forbidden':
      return strings.errors.forbidden;
    case 'password_change_required':
      return strings.passwordChange.intro;
    case 'reauth_required':
      return strings.passwordChange.reauthPrompt;
    case 'not_found':
      return strings.errors.notFound;
    case 'payload_too_large':
      return strings.errors.tooLarge;
    case 'malformed_request':
    case 'validation_failed':
    case 'unsupported_media_type':
    case 'cross_origin_request':
      return strings.errors.badRequest;
    case 'password_rejected':
      return strings.passwordIssues.rejected;
    case 'internal_error':
      return strings.errors.unexpected;
    default:
      return assertNever(code, 'Unmapped problem code');
  }
}

export function passwordIssueMessage(code: PasswordIssueCode): string {
  switch (code) {
    case 'too_short':
      return strings.passwordIssues.tooShort;
    case 'too_long':
      return strings.passwordIssues.tooLong;
    case 'common':
      return strings.passwordIssues.common;
    case 'contains_context':
      return strings.passwordIssues.containsContext;
    default:
      return assertNever(code, 'Unmapped password issue');
  }
}

const PROBLEM_SET: ReadonlySet<string> = new Set(PROBLEM_CODES);
const ISSUE_SET: ReadonlySet<string> = new Set(PASSWORD_ISSUE_CODES);

/** Narrows a code from the wire. An unknown one (a newer server) is `undefined`, never trusted. */
export const asProblemCode = (code: unknown): ProblemCode | undefined =>
  typeof code === 'string' && PROBLEM_SET.has(code) ? (code as ProblemCode) : undefined;

export const asPasswordIssueCode = (code: unknown): PasswordIssueCode | undefined =>
  typeof code === 'string' && ISSUE_SET.has(code) ? (code as PasswordIssueCode) : undefined;
