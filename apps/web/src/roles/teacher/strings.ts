// The strings of the teacher's list of sessions, loaded with the teacher's layout (D-117, T2.2).
const plural = new Intl.PluralRules('ar');
type Forms = Readonly<Record<'one' | 'two' | 'few' | 'many' | 'other', string>>;
/** «طالب واحد», «طالبان», «24 طالبًا». */
const counted = (count: number, forms: Forms): string => {
  const form = plural.select(count);
  const words = forms[form === 'zero' ? 'other' : form];
  return form === 'one' || form === 'two' ? words : `${count} ${words}`;
};

export const sessionStrings = {
  title: 'الحصص',
  today: 'اليوم',
  noSessions: 'لا توجد حصص اليوم.',
  closed: 'اليوم عطلة:',
  waiting: 'بانتظار التسجيل',
  between: (starts: string, ends: string) => `${starts} إلى ${ends}`,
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
  // What a session waits for.
  starts: (time: string) => `تبدأ ${time}`,
  missing: 'لم يُسجَّل الحضور',
  sent: 'أُرسل الحضور',
  cancelled: 'ملغاة',
  over: 'انتهت مهلة التسجيل',
  hoursLeft: (hours: number) =>
    hours === 0
      ? 'باقٍ أقل من ساعة'
      : `باقٍ ${counted(hours, {
          one: 'ساعة واحدة',
          two: 'ساعتان',
          few: 'ساعات',
          many: 'ساعة',
          other: 'ساعة',
        })}`,
  take: 'تسجيل الحضور',
  takeFor: (session: string) => `تسجيل الحضور: ${session}`,
  show: 'عرض الحضور',
  showFor: (session: string) => `عرض الحضور: ${session}`,
  notHeld: 'لم تُعقد',
  notHeldFor: (session: string) => `لم تُعقد: ${session}`,
  back: 'العودة إلى الحصص',
  // Sent, and still to be corrected (T2.3).
  sentEarlier: 'حصص سابقة أُرسل حضورها',
} as const;
