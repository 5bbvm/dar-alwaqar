// The strings of the admin's home, loaded with the layout (D-117, T1.5).

/** The noun after a number shown apart, by the Arabic rules: 98 «طالبًا», 7 «معلمين». */
const plural = new Intl.PluralRules('ar');
type Forms = Readonly<Record<'one' | 'two' | 'few' | 'many' | 'other', string>>;
const noun = (forms: Forms) => (count: number) => {
  const form = plural.select(count);
  return forms[form === 'zero' ? 'other' : form];
};

export const homeStrings = {
  // The numbers (screen 16).
  students: noun({ one: 'طالب', two: 'طالبان', few: 'طلاب', many: 'طالبًا', other: 'طالب' }),
  parents: noun({
    one: 'ولي أمر',
    two: 'وليّا أمر',
    few: 'أولياء أمور',
    many: 'ولي أمر',
    other: 'ولي أمر',
  }),
  teachers: noun({ one: 'معلم', two: 'معلمان', few: 'معلمين', many: 'معلمًا', other: 'معلم' }),
  sections: noun({ one: 'شعبة', two: 'شعبتان', few: 'شعب', many: 'شعبة', other: 'شعبة' }),
  show: 'عرض',
  showWithoutSection: 'عرض الطلاب بلا شعبة',
  // Today's sessions.
  today: 'حصص اليوم',
  noSessions: 'لا توجد حصص اليوم.',
  closed: 'اليوم عطلة:',
  cancelled: 'ملغاة',
  submitted: 'أُرسل الحضور',
  notStarted: 'لم تبدأ',
  absent: (count: number) => `غائب: ${count}`,
} as const;
