// The strings of the sheets that manage the admins, loaded with them (D-117). Approved with the Phase 1 screens.
export const memberStrings = {
  addTitle: 'إضافة عضو إدارة',
  ways: { new: 'شخص جديد', existing: 'حساب موجود' },
  warning: 'عضو الإدارة يرى كل بيانات المركز ويغيّرها. يصل تنبيه إلى جميع أعضاء الإدارة.',
  add: 'إضافة',
  exists: 'أُنشئ هذا الحساب من قبل. يمكن إصدار بيانات دخول جديدة له من قائمة أعضاء الإدارة.',
  alreadyAdmin:
    'هذا الحساب من أعضاء الإدارة الآن. يمكن إصدار بيانات دخول جديدة له من قائمة أعضاء الإدارة.',
  noOtherAccount: 'لا يوجد حساب آخر.',
  promoteTitle: (name: string) => `إضافة ${name} إلى الإدارة؟`,
  sessionsEnd: 'تنتهي جلساته الآن على كل أجهزته.',
  reissue: 'إصدار بيانات دخول جديدة',
  reissueTitle: (name: string) => `إصدار بيانات دخول جديدة ل${name}؟`,
  reissueBody: 'تتوقف كلمة المرور ورمز الإعداد السابقان. يصل تنبيه إلى جميع أعضاء الإدارة.',
  remove: 'إزالة',
  removeFromAdmins: 'إزالة عضو إدارة',
  removeTitle: (name: string) => `إزالة ${name} من الإدارة؟`,
  removeBody: 'تنتهي جلساته فورًا وتُحذف وسائل التحقق الخاصة به. يبقى حسابه بأدواره الأخرى.',
} as const;
