// The strings of the signed-in admin's screens, loaded with them (D-117).
export const adminStrings = {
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
} as const;
