// The strings of the teacher's sessions and attendance, loaded with the teacher's layout (D-117, T2.2).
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
  // One session.
  attendanceOf: (section: string) => `حضور ${section}`,
  hint: 'الكل حاضر. يكفي اختيار من تغيّب أو تأخّر أو اعتذر.',
  nobody: 'لا يوجد طلاب في الشعبة في هذا اليوم، فلا يُطلب حضور.',
  overLong: 'انتهت مهلة تسجيل الحضور (48 ساعة). التسجيل الآن من إدارة المركز.',
  cancelledLong: 'هذه الحصة ملغاة، ولا يُطلب فيها حضور.',
  sentAt: (time: string) => `أُرسل الحضور ${time}`,
  back: 'العودة إلى الحصص',
  statuses: { present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'معذور' },
  everyone: 'الكل حاضر',
  send: 'إرسال',
  // The question before sending.
  sendTitle: 'إرسال الحضور؟',
  goBack: 'رجوع',
  // What came back.
  done: 'أُرسل الحضور.',
  // The answer may be all that was lost.
  offline: 'تعذّر الاتصال، ولم يتأكّد إرسال الحضور. الاختيارات باقية ما دامت هذه الصفحة مفتوحة.',
  // By a colleague, or by this teacher when the answer was lost.
  recorded: 'حضور هذه الحصة مسجَّل من قبل. تُعرض النتيجة المسجّلة.',
  listChanged: 'تغيّرت قائمة طلاب الشعبة، ولم يُرسل الحضور. يُرجى مراجعة القائمة ثم الإرسال من جديد.',
  joined: (names: string) => `أُضيف: ${names}`,
  gone: (names: string) => `لم يعد في القائمة: ${names}`,
  // A session that did not take place (screen 41).
  notHeldTitle: 'لم تُعقد هذه الحصة؟',
  notHeldBody:
    'لن يُسجَّل حضور لهذه الحصة، ولا يصل إشعار إلى أولياء الأمور. تستطيع إدارة المركز وحدها التراجع عن ذلك.',
  notHeldConfirm: 'تأكيد: لم تُعقد',
  // Leaving with choices that were not sent.
  leaveTitle: 'الخروج دون إرسال؟',
  leaveBody: 'لم يُرسل ما اختير في هذه الصفحة، وسيُفقد.',
  stay: 'البقاء هنا',
  leave: 'خروج دون إرسال',
} as const;
