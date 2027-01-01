// The strings about a student's section, loaded with the people's and the sections' pages (D-117, T1.4).

/** «24 طالبًا»: Arabic counts by its own rules, and two of anything has its own word. */
const plural = new Intl.PluralRules('ar');
type Forms = Readonly<Record<'one' | 'two' | 'few' | 'many' | 'other', string>>;
function counted(count: number, forms: Forms): string {
  const form = plural.select(count);
  if (form === 'one' || form === 'two') return forms[form];
  return `${count} ${forms[form === 'zero' ? 'other' : form]}`;
}

export const enrollmentStrings = {
  section: 'الشعبة',
  none: 'بلا شعبة',
  needsSection: 'يحتاج شعبة',
  since: (day: string) => `منذ ${day}`,
  startsOn: (day: string) => `ابتداءً من ${day}`,
  lastDay: (day: string) => `آخر يوم: ${day}`,
  past: 'الشعب السابقة',
  between: (first: string, last: string) => `${first} إلى ${last}`,
  againTomorrow: 'يمكن تسجيله في شعبة ابتداءً من الغد.',
  // Enrolling.
  enroll: 'تسجيل في شعبة',
  enrollTitle: (student: string) => `تسجيل ${student} في شعبة`,
  enrollConfirm: 'تسجيل',
  name: 'الاسم',
  choose: 'اختيار الشعبة',
  from: 'من تاريخ',
  fromHelp: 'حتى 30 يومًا مضت.',
  // Transferring.
  transfer: 'نقل',
  transferTitle: (student: string) => `نقل ${student}`,
  fromSection: (section: string) => `من: ${section}`,
  to: 'إلى',
  startingOn: 'ابتداءً من',
  // Ending.
  end: 'إنهاء',
  endTitle: (student: string, section: string) => `إنهاء تسجيل ${student} في ${section}`,
  last: 'آخر يوم',
  mistake: (day: string) => `إذا كان التسجيل خطأً، يُرجى اختيار ${day}.`,
  endBody: 'يبقى سجل حضوره وتقييمه. يمكن تسجيله في شعبة أخرى لاحقًا.',
  endConfirm: 'إنهاء التسجيل',
  // What stops a change.
  sectionMissing: 'يُرجى اختيار الشعبة.',
  noSection: 'لا توجد شعبة يمكن اختيارها.',
  dayOutside: (first: string, last: string) => `يُرجى اختيار تاريخ من ${first} إلى ${last}.`,
  dayRefused: 'لا يمكن اختيار هذا التاريخ.',
  transferMarked: 'لا يمكن النقل بتاريخ سُجِّل حضوره فيه أو بعده.',
  endMarked: 'لا يمكن إنهاء التسجيل بتاريخ سُجِّل بعده حضوره.',
  overlap: 'الطالب مسجَّل في شعبة في هذا التاريخ أو بعده.',
  sectionUnavailable: 'لم تعد هذه الشعبة متاحة. يُرجى اختيار شعبة أخرى.',
  // A new student.
  sectionAndDay: (section: string, day: string) => `${section} · من ${day}`,
  studentRefused: 'لم يُحفظ الطالب. الاسم أو التاريخ غير مقبول.',
  studentSection: 'لم يُحفظ الطالب. لم تعد هذه الشعبة متاحة، ويُرجى اختيار شعبة أخرى.',
  studentExists: 'أُنشئ هذا الطالب من قبل. يُرجى مراجعة الشعبة وأولياء الأمور في ملفه.',
  // A section's students.
  students: (count: number) =>
    count === 0
      ? 'بلا طلاب'
      : counted(count, {
          one: 'طالب واحد',
          two: 'طالبان',
          few: 'طلاب',
          many: 'طالبًا',
          other: 'طالب',
        }),
  studentsTitle: (count: number) => `الطلاب: ${count}`,
  inUse: (count: number) =>
    `لا يمكن أرشفة شعبة فيها طلاب. يلزم نقل ${counted(count, {
      one: 'طالب واحد أو إنهاء تسجيله',
      two: 'طالبين أو إنهاء تسجيلهما',
      few: 'طلاب أو إنهاء تسجيلهم',
      many: 'طالبًا أو إنهاء تسجيلهم',
      other: 'طالب أو إنهاء تسجيلهم',
    })} أولًا.`,
  inUseNow: 'لا يمكن أرشفة شعبة فيها طلاب.',
  showStudents: 'عرض طلاب الشعبة',
} as const;
