// The parents' own strings (D-117, T3.1, screen 11). The child's name comes isolated; the words agree with the child.

type Words = Record<'male' | 'female', string>;

const statuses = {
  present: { male: 'حاضر', female: 'حاضرة' },
  late: { male: 'متأخر', female: 'متأخرة' },
  absent: { male: 'غائب', female: 'غائبة' },
  excused: { male: 'معذور', female: 'معذورة' },
} as const satisfies Record<string, Words>;

export const inboxStrings = {
  statuses,
  today: (name: string, status: string) => `${name} ${status} اليوم`,
  corrected: (name: string, status: string) => `تصحيح: ${name} ${status}`,
  evaluation: (name: string) => `تقييم جديد: ${name}`,
  unread: 'جديد', // For screen readers, before the title
  kept: 'تُحفظ الإشعارات 6 أشهر.',
  older: 'عرض الأقدم',
} as const;

export const familyStrings = {
  statuses,
  // The same words as on the teacher's page; the catalogues' test compares them.
  subjects: { memorization: 'الحفظ', tajweed: 'التجويد', behavior: 'السلوك' },
  /** From the best, 1, to 4. */
  grades: ['ممتاز', 'جيد جدًا', 'جيد', 'يحتاج متابعة'],
  children: 'الأبناء', // The name of the choice between them
  noChildren: 'لا يوجد طالب مرتبط بهذا الحساب. يُرجى التواصل مع إدارة المركز.',
  noteUnavailable: 'تعذّر عرض الملاحظة الآن.',
  // Home (screen 9).
  last: 'آخر حصة',
  noLast: 'لا حصص مسجّلة بعد.',
  assignment: 'الواجب القادم',
  since: (day: string) => `منذ ${day}`,
  noAssignment: 'لا يوجد واجب.',
  assignmentUnavailable: 'تعذّر عرض الواجب الآن.',
  next: 'الحصة القادمة',
  noNext: 'لا توجد حصة قريبة.',
  // The record (screen 10).
  noEvaluation: 'بلا تقييم',
  // Contact (screen 12).
  center: 'المركز',
  call: 'اتصال بالمركز',
  centerGroup: 'مجموعة المركز',
  sectionGroup: 'مجموعة الشعبة',
  noContact: 'لم تُضف إدارة المركز طريقة تواصل بعد.',
} as const;

/** Turning the notifications on (T3.2, screens 13 and 14). */
export const pushCardStrings = {
  title: 'تفعيل الإشعارات',
  when: 'يصل إشعار عند الغياب أو التأخر أو العذر، وعند كل تصحيح وكل تقييم جديد.',
  lockScreen: 'يظهر على شاشة القفل نص عام بلا أسماء.',
  enable: 'تفعيل',
  denied:
    'الإشعارات موقوفة من إعدادات الهاتف. يمكن السماح بها من إعدادات الهاتف، ثم فتح التطبيق من جديد. تبقى كل الإشعارات متاحة هنا.',
  unsupported: 'هذا المتصفح لا يستقبل إشعارات المركز. تبقى كل الإشعارات متاحة هنا.',
} as const;
