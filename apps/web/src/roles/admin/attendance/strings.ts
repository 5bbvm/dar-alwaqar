// The strings of the admin's missing attendance and of a section's previous sessions (D-117, T2.3).
export const pastStrings = {
  missing: 'حضور ناقص',
  older: (count: number) => `حصص أقدم بلا حضور: ${count}`,
  newestOnly: (shown: number) => `تُعرض أحدث ${shown} منها.`,
  record: 'تسجيل',
  complete: 'إكمال',
  open: 'فتح',
  withoutStatus: (count: number) => `طالب بلا حالة: ${count}`,
  backToSession: 'العودة إلى حضور الحصة',
  // A section's previous sessions (screen 42).
  title: 'الحصص السابقة',
  none: 'لا توجد حصص سابقة بعد.',
  showOlder: 'عرض الأقدم',
  notHeld: 'لم تُعقد',
  waiting: 'لم يُسجَّل الحضور',
  nobody: 'بلا طلاب',
  everyone: 'الكل حاضر',
  counts: { absent: 'غائب', late: 'متأخر', excused: 'معذور' },
} as const;
