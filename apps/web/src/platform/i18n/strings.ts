// Every user-facing string of the app, in one place (CLAUDE.md conventions, T0.7 design V2/V3).
// Copy uses neutral address (D-091). Strings beyond the approved design were approved by the
// maintainer with the T0.7 batch report (D-102).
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
    showPassword: 'إظهار كلمة المرور',
    hidePassword: 'إخفاء كلمة المرور',
    submit: 'دخول',
    submitting: 'جارٍ الدخول…',
    help: 'نسيت رمز الدخول أو كلمة المرور؟ يُرجى التواصل مع إدارة المركز.',
    codeLength: `رمز الدخول ${LOGIN_CODE_LENGTH} أرقام`,
    throttled: 'محاولات خاطئة كثيرة. يُرجى المحاولة بعد:',
    throttleOver: 'يمكنك المحاولة الآن',
  },
  passwordChange: {
    title: 'كلمة مرور جديدة', // The design's heading was not in neutral address
    intro: 'كلمة المرور الحالية مؤقتة. يُرجى اختيار كلمة مرور خاصة بك.',
    newPassword: 'كلمة المرور الجديدة',
    confirm: 'تأكيد كلمة المرور',
    submit: 'حفظ والمتابعة',
    submitting: 'جارٍ الحفظ…',
    ruleLength: `${PASSWORD_LIMITS.minCodePoints} أحرف على الأقل`,
    ruleCommon: 'غير شائعة',
    ruleContext: `لا تحتوي رمز الدخول أو اسمك أو اسم المركز أو ${DIGIT_RUN_LENGTH} أرقام متتالية أو متكررة`,
    mismatch: 'كلمتا المرور غير متطابقتين. يُرجى إعادة كتابتها.',
    reauthPrompt: 'يُرجى إدخال كلمة المرور المؤقتة مرة أخرى',
    reauthWrong: 'كلمة المرور المؤقتة غير صحيحة.',
    reauthField: 'كلمة المرور المؤقتة',
    reauthSubmit: 'متابعة',
    rules: 'شروط كلمة المرور',
    ruleMet: 'محقق', // The screen-reader state of a checklist line
    ruleFailed: 'غير محقق',
    signOut: 'تسجيل الخروج',
    done: 'تم تغيير كلمة المرور',
  },
  errors: {
    invalidCredentials: 'رمز الدخول أو كلمة المرور غير صحيحة.',
    busy: 'الخدمة مشغولة، يُرجى المحاولة بعد لحظات.',
    // The service is closed after a restore (T0.8d).
    closed: 'الخدمة متوقفة مؤقتاً للصيانة. يُرجى المحاولة لاحقاً.',
    adminUnavailable: 'دخول حسابات الإدارة غير متاح حالياً.',
    unexpected: 'حدث خطأ غير متوقع.',
    reference: 'رقم المرجع:',
    offline: 'تعذّر الاتصال. يُرجى التحقّق من الاتصال بالإنترنت.',
    sessionEnded: 'انتهت الجلسة، يُرجى تسجيل الدخول من جديد.',
    // Codes the approved design gives no wording for.
    forbidden: 'هذا الإجراء غير مسموح.',
    tooManyAttempts: 'محاولات كثيرة. يُرجى المحاولة لاحقاً.',
    notFound: 'لم يُعثر على المطلوب.',
    tooLarge: 'البيانات المرسلة أكبر من المسموح.',
    badRequest: 'تعذّر قبول الطلب. يُرجى تحديث الصفحة والمحاولة مرة أخرى.',
    retry: 'إعادة المحاولة',
  },
  passwordIssues: {
    // The design names the rules but not the refusal sentences.
    tooShort: `كلمة المرور أقصر من ${PASSWORD_LIMITS.minCodePoints} أحرف.`,
    tooLong: 'كلمة المرور أطول من المسموح.',
    common: 'كلمة المرور شائعة وسهلة التخمين.',
    rejected: 'كلمة المرور غير مقبولة.',
    containsContext: `كلمة المرور تحتوي رمز الدخول أو اسمك أو اسم المركز أو ${DIGIT_RUN_LENGTH} أرقام متتالية أو متكررة.`,
  },
  errorScreen: {
    title: 'تعذّر تحميل الصفحة',
    body: 'يُرجى التحقّق من الاتصال ثم المحاولة مرة أخرى.',
    closedTitle: 'الخدمة متوقفة مؤقتاً',
    closedBody: 'نُجري أعمال صيانة. يُرجى المحاولة لاحقاً.',
  },
  shell: {
    loading: 'جارٍ التحميل…', // The skeleton's screen-reader text
    navigation: 'التنقّل', // The tab bar's and the rail's name
    notifications: 'الإشعارات', // The bell's name
    notificationsEmpty: 'ستظهر هنا الإشعارات.',
    newNotifications: 'توجد إشعارات جديدة', // The bell's dot, for screen readers
    account: 'الحساب', // The avatar's name and the account sheet's title
    changeRole: 'تبديل الدور', // The role chip's name, before the current role
    switchTo: 'التبديل إلى',
    roleSwitchDenied: 'لا يمكنك التبديل إلى هذا الدور.',
    signOut: 'تسجيل الخروج',
    signOutConfirm: 'تسجيل الخروج؟',
    signOutHint: 'يلزم رمز الدخول وكلمة المرور للعودة.',
    signOutFailed: 'تعذّر تسجيل الخروج. يُرجى التحقّق من الاتصال والمحاولة مرة أخرى.',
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
    // Approved with the T0.7 batch report (D-102); studentHome is design §5.3 and teacherSessions
    // the approved mockup.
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
    install: 'تثبيت', // The button that opens the browser's install prompt
    steps: 'خطوات التثبيت', // The steps list's name
    // The design names the steps (V7) but not their wording.
    iosSteps: [
      'اضغط «مشاركة» في شريط المتصفّح، أو «…» ثم «مشاركة».',
      'اختر «إضافة إلى الشاشة الرئيسية».',
      'افتح التطبيق من الشاشة الرئيسية.',
    ],
    // Android browsers without an install prompt (V7).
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
  mfa: {
    // The admin MFA screens: the T0.7b design, reviewed and approved, final wording (D-103).
    grantRequired:
      'لا يمكن دخول حساب الإدارة هذا قبل إعداد التحقق بخطوتين. يُرجى التواصل مع حساب إدارة آخر أو مسؤول النظام.',
    dead: 'انتهت مهلة خطوة التحقق. يُرجى تسجيل الدخول من جديد.',
    deadEnrolment:
      'انتهت مهلة الإعداد. إذا كان الرمز المستخدم رمز إعداد فقد أصبح غير صالح، ويلزم رمز إعداد جديد من حساب إدارة آخر.',
    cancel: 'إلغاء',
    back: 'رجوع',
    verifyTitle: 'الخطوة الثانية',
    verifyIntro: 'لحماية حساب الإدارة، يُرجى التحقق بإحدى الطرق التالية.',
    or: 'أو',
    passkeySignIn: 'الدخول بمفتاح المرور',
    passkeyUnsupported: 'هذا المتصفح لا يدعم مفاتيح المرور. يمكن استخدام رمز التطبيق.',
    passkeyCancelled:
      'لم يكتمل التحقق بمفتاح المرور. يمكن المحاولة مرة أخرى أو استخدام رمز التطبيق.',
    passkeyUnusable: 'تعذّر استخدام مفتاح المرور على هذا الجهاز.',
    passkeyRejected: 'تعذّر التحقق بمفتاح المرور هذا.',
    passkeyNow: 'يمكن الدخول بمفتاح المرور الآن.',
    appCode: 'رمز التطبيق',
    appCodeHelp: 'يُرجى فتح تطبيق المصادقة وإدخال الرمز الظاهر تحت «دار الوقار».',
    appCodePlaceholder: '6 أرقام',
    confirm: 'تأكيد',
    confirming: 'جارٍ التحقق…',
    appCodeWrong: 'الرمز غير صحيح أو انتهت صلاحيته.',
    useRecoveryCode: 'استخدام رمز استرداد',
    recoveringIntro:
      'التحقق بخطوتين قيد الإعداد من جديد لهذا الحساب. يُرجى إدخال رمز الإعداد أو أحد رموز الاسترداد.',
    lostAccess:
      'عند فقدان الوصول إلى مفتاح المرور وتطبيق المصادقة ورموز الاسترداد، يُرجى التواصل مع حساب إدارة آخر في المركز.',
    // The code screen, by phase (design 4.2).
    recoveryTitle: 'رمز الاسترداد',
    enrolmentTitle: 'رمز الإعداد',
    recoveryField: 'رمز الاسترداد',
    enrolmentField: 'رمز الإعداد أو رمز الاسترداد',
    recoveryWarning:
      'استخدام الرمز يُلغي مفتاح المرور وتطبيق المصادقة الحاليين وينهي كل الجلسات المفتوحة، ثم يطلب إعداد بديلين فوراً.',
    recoveryTimeLimit:
      'بعد المتابعة تبدأ مهلة 15 دقيقة للإعداد. يُرجى تثبيت تطبيق المصادقة قبل المتابعة.',
    enrolmentWarning:
      'بعد استخدام الرمز تبدأ مهلة 15 دقيقة لإعداد مفتاح مرور وتطبيق مصادقة. يُرجى تثبيت تطبيق المصادقة قبل المتابعة. رمز الإعداد يُستخدم مرة واحدة فقط.',
    codeLength: 'يتكوّن الرمز من 26 حرفاً ورقماً.',
    codeWrong: 'الرمز غير صحيح أو مستخدم من قبل.',
    continue: 'متابعة',
    // Enrolment (design 4.3).
    enrolTitle: 'تفعيل التحقق بخطوتين',
    enrolIntroFirst:
      'حسابات الإدارة تحتاج خطوة ثانية عند الدخول. يُرجى إعداد مفتاح مرور وتطبيق مصادقة، فكلاهما مطلوب. يُرجى تثبيت تطبيق المصادقة على الهاتف قبل البدء.',
    enrolIntroAfterCode:
      'تم إلغاء وسائل التحقق السابقة. يُرجى إعداد مفتاح مرور وتطبيق مصادقة جديدين.',
    enrolNoPasskeys:
      'هذا المتصفح لا يدعم مفاتيح المرور، وهي مطلوبة لحسابات الإدارة. يُرجى استخدام متصفح حديث مثل Chrome أو Safari أو Edge.',
    stepOf: (step: number) => `${step} من 2`,
    stepsLabel: 'خطوات التفعيل',
    stepPasskey: 'مفتاح المرور',
    stepApp: 'تطبيق المصادقة',
    stepDone: 'تم',
    passkeyExplain:
      'مفتاح المرور يحمي الحساب ببصمة الإصبع أو الوجه أو رمز قفل الجهاز. لا يُرسل شيء منها إلى المركز.',
    passkeyCreate: 'إنشاء مفتاح مرور',
    passkeyCreated: 'تم إنشاء مفتاح المرور.',
    passkeyCreateCancelled: 'لم يكتمل إنشاء مفتاح المرور. يُرجى المحاولة مرة أخرى.',
    passkeyRegisteredHere: 'مفتاح المرور مسجَّل على هذا الجهاز لهذه الخطوة.',
    passkeyCreateFailed: 'تعذّر تسجيل مفتاح المرور. يُرجى المحاولة مرة أخرى.',
    scan: 'يُرجى مسح الرمز بتطبيق المصادقة (مثل Google Authenticator أو Microsoft Authenticator).',
    qrLabel: 'رمز QR لإعداد تطبيق المصادقة',
    openInApp: 'فتح في تطبيق المصادقة',
    manualToggle: 'لا يمكن المسح؟ إدخال المفتاح يدوياً',
    manualSettings: 'النوع: حسب الوقت · 6 أرقام · كل 30 ثانية',
    copyKey: 'نسخ المفتاح',
    keyCopied: 'تم نسخ المفتاح.',
    copyKeyFailed: 'يُرجى نسخ المفتاح يدوياً.',
    appConfirmField: 'الرمز الظاهر في التطبيق',
    appConfirmWrong:
      'الرمز غير صحيح. يُرجى التأكد من أن وقت الهاتف مضبوط تلقائياً، ثم إدخال الرمز الجديد.',
    cancelEnrolPrompt:
      'إلغاء الإعداد قد يُبطل الرمز المستخدم: رمز الإعداد يُستخدم مرة واحدة فقط، ويلزم بعدها رمز جديد من حساب إدارة آخر.',
    cancelEnrol: 'إلغاء الإعداد',
    keepEnrolling: 'متابعة الإعداد',
    // The recovery codes (design 4.4).
    codesTitle: 'رموز الاسترداد',
    codesLead: 'تم تفعيل التحقق بخطوتين. هذه الرموز تُعرض مرة واحدة فقط.',
    codesBody:
      'يُستخدم كل رمز مرة واحدة إذا فُقد مفتاح المرور وتطبيق المصادقة. يُرجى حفظها في مكان آمن خارج هذا الجهاز، مثل ورقة مطبوعة في مكان مغلق.',
    copyCodes: 'نسخ الرموز',
    codesCopied: 'تم نسخ الرموز.',
    copyCodesFailed: 'يُرجى نسخ الرموز يدوياً.',
    downloadCodes: 'تنزيل ملف نصي',
    printCodes: 'طباعة',
    savedCodes: 'حفظت الرموز في مكان آمن',
    codesFileTitle: 'دار الوقار — رموز الاسترداد',
  },
  // The signed-in admin's security screens (T0.7b design 4.6, 4.7).
  admin: {
    you: 'أنت',
    userAccount: 'حساب مستخدم', // A subject who is not an admin, until T1.3
    system: 'النظام', // A notice with no actor
    noticesTitle: 'التنبيهات الأمنية',
    noticesEmpty: 'لا توجد تنبيهات أمنية جديدة.',
    noticesMore: 'توجد تنبيهات أخرى',
    markAllSeen: 'تعليم الكل كمقروء',
    noticeAccount: (name: string) => `الحساب: ${name}`,
    noticeBy: (name: string) => `بواسطة: ${name}`,
    noticeTitles: {
      'account.failure_pattern': 'محاولات دخول خاطئة متكررة',
      'mfa.failure_pattern': 'محاولات تحقق خاطئة متكررة',
      'mfa.login_totp': 'دخول برمز تطبيق المصادقة',
      'mfa.enrolled': 'تفعيل التحقق بخطوتين',
      'mfa.recovery_used': 'استخدام رمز استرداد',
      'mfa.reset_by_peer': 'إعادة ضبط التحقق بخطوتين',
      'mfa.break_glass': 'إعادة ضبط من مسؤول النظام',
      'mfa.cleared_after_restore': 'إلغاء التحقق بخطوتين بعد استعادة البيانات',
      'backup.downloaded': 'بدء تنزيل نسخة احتياطية',
      'service.errors': 'أخطاء متكررة في النظام',
    },
    /** The system's own notices (T0.8e, D-109): a title and what to do, per kind. */
    alertTitles: {
      backup_missing: 'لا توجد نسخة احتياطية حديثة',
      audit_digest: 'تغيّر غير متوقع في سجل الأمان',
      erasure_ledger: 'عاد حساب سبق حذفه',
      alerting: 'تنبيهات الأخطاء متوقفة',
    },
    alertDetails: {
      backup_missing: 'لم تُحفظ نسخة احتياطية منذ يوم ونصف. أخبر المسؤول التقني.',
      audit_digest: 'سجل الأمان لا يطابق ما حُفظ عنه سابقاً. أخبر المسؤول التقني فوراً.',
      erasure_ledger: 'حساب حُذف سابقاً ظهر من جديد. أخبر المسؤول التقني فوراً.',
      alerting: 'تعذّرت قراءة عدد الأخطاء، فلن تصل تنبيهاتها. أخبر المسؤول التقني.',
    },
    serverErrors: (errors: number, appErrors: number) =>
      appErrors > 0
        ? `عدد الأخطاء في الخادم: ${errors} خلال ساعة · وفي التطبيق على الأجهزة: ${appErrors}`
        : `عدد الأخطاء في الخادم: ${errors} خلال ساعة`,
    enrolmentCodeUsed: 'استخدام رمز إعداد',
    unreadableTitle: 'تنبيه أمني',
    unreadableDetail: 'تعذّر عرض التفاصيل.',
    failures: (count: number) => `عدد المحاولات: ${count} خلال 24 ساعة`,
    failuresFactor: { totp: 'رمز التطبيق', code: 'رموز الاسترداد' },
    codesRemaining: (remaining: number) => `رموز الاسترداد المتبقية: ${remaining} من 10`,
    securityTitle: 'أمان حسابات الإدارة',
    noOtherAdmins:
      'لا يوجد حساب إدارة آخر. إعادة الضبط تتطلب حساب إدارة آخر؛ في حالة الطوارئ يتولاها مسؤول النظام.',
    reset: 'إعادة ضبط التحقق بخطوتين',
    resetLead: 'سيؤدي ذلك فوراً إلى:',
    resetSessions: (name: string) => `إنهاء جلسات ${name} المفتوحة`,
    resetFactors: 'إلغاء مفتاح المرور وتطبيق المصادقة ورموز الاسترداد',
    resetCode: 'إصدار رمز إعداد صالح لمدة 72 ساعة',
    handover: 'يُسلَّم الرمز شخصياً بعد التأكد من هوية صاحبه، ولا يُرسَل برسالة أو بريد إلكتروني.',
    resetConfirm: 'تأكيد إعادة الضبط',
    currentPassword: 'كلمة المرور الحالية',
    wrongPassword: 'كلمة المرور غير صحيحة.',
    continue: 'متابعة',
    resultTitle: 'رمز الإعداد',
    validUntil: (when: string) => `صالح حتى ${when}`,
    done: 'تم',
    resetGone: 'تعذّرت إعادة الضبط: الحساب لم يعد حساب إدارة نشطاً.',
    // The backups (T0.8c, D-108).
    backupsTitle: 'النسخ الاحتياطية',
    backupLatest: 'آخر نسخة احتياطية',
    backupSize: (megabytes: string) => `الحجم: ${megabytes} ميغابايت`,
    backupNone: 'لا توجد نسخة احتياطية بعد.',
    backupStale: 'لم تُنشأ نسخة احتياطية جديدة منذ أكثر من يوم ونصف. يُرجى إبلاغ مسؤول النظام.',
    backupDownload: 'تنزيل النسخة',
    backupLead:
      'الملف مشفّر، ولا يُفتح إلا بمفتاح خاص محفوظ خارج النظام. يُرجى حفظه في المكان المتفق عليه فقط.',
    backupNotified: 'يصل تنبيه بالتنزيل إلى كل حسابات الإدارة.',
    backupReady: 'الملف جاهز. إذا لم يبدأ الحفظ تلقائياً، يُرجى الضغط على «حفظ الملف».',
    backupSave: 'حفظ الملف',
    backupGone: 'لم تعد هذه النسخة متوفرة. تم تحديث الصفحة.',
  },
  roles: {
    // Neutral labels for the role chip and the role sheet.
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
    case 'service_unavailable':
      return strings.errors.closed;
    case 'admin_login_unavailable':
      return strings.errors.adminUnavailable;
    case 'unauthenticated':
      return strings.errors.sessionEnded;
    case 'too_many_attempts':
      return strings.errors.tooManyAttempts;
    case 'forbidden':
      return strings.errors.forbidden;
    // An admin without an MFA grant (T0.5b; wording T0.7b).
    case 'mfa_grant_required':
      return strings.mfa.grantRequired;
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
