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
