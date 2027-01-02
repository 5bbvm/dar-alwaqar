// The strings of one session's attendance, loaded with its page (D-117, T2.2, T2.3).
export const attendanceStrings = {
  between: (starts: string, ends: string) => `${starts} إلى ${ends}`,
  starts: (time: string) => `تبدأ ${time}`,
  attendanceOf: (section: string) => `حضور ${section}`,
  hint: 'الكل حاضر. يكفي اختيار من تغيّب أو تأخّر أو اعتذر.',
  nobody: 'لا يوجد طلاب في الشعبة في هذا اليوم، فلا يُطلب حضور.',
  overLong: 'انتهت مهلة تسجيل الحضور (48 ساعة). التسجيل الآن من إدارة المركز.',
  cancelledLong: 'هذه الحصة ملغاة، ولا يُطلب فيها حضور.',
  sentAt: (time: string) => `أُرسل الحضور ${time}`,
  statuses: { present: 'حاضر', absent: 'غائب', late: 'متأخر', excused: 'معذور' },
  everyone: 'الكل حاضر',
  send: 'إرسال',
  // Correcting (screens 7, 8 and 43).
  none: 'بلا حالة',
  until: (time: string) => `التعديل متاح حتى ${time}.`,
  closed: 'انتهت مهلة التعديل (48 ساعة). التعديل الآن من إدارة المركز.',
  correct: 'تصحيح',
  correctNamed: (name: string) => `تصحيح حضور ${name}`,
  complete: 'إكمال',
  completeNamed: (name: string) => `إكمال حضور ${name}`,
  current: (status: string) => `الحالة الحالية: ${status}`,
  logged: 'يُسجَّل التعديل.',
  saveCorrection: 'حفظ التصحيح',
  completeTitle: (name: string) => `حالة ${name} في هذه الحصة`,
  enteredLate: (name: string) => `أُدخل تسجيل ${name} في الشعبة بعد إرسال حضور هذه الحصة.`,
  save: 'حفظ',
  corrected: 'حُفظت الحالة.',
  // By a colleague, or by this account when the answer was lost.
  correctedMeanwhile: 'تغيّرت حالة هذا الطالب في هذه الأثناء. تُعرض الحالة الحالية.',
  studentGone: 'لم يعد هذا الطالب في قائمة هذه الحصة، ولم تُحفظ الحالة.',
  // The evaluation beside the status (T2.4, screen 5).
  evaluation: 'التقييم',
  evaluatedOf: (count: number, all: number) => `${count} من ${all}`,
  evaluated: 'تم',
  evaluate: 'تقييم',
  evaluateNamed: (name: string) => `تقييم ${name}`,
  change: 'تعديل',
  changeNamed: (name: string) => `تعديل تقييم ${name}`,
  showEvaluation: 'عرض',
  showNamed: (name: string) => `عرض تقييم ${name}`,
  notHere: 'من لم يحضر',
  evaluationGoes: 'يُحذف تقييم هذا الطالب في هذه الحصة مع ملاحظته إن وُجدت، ولا يمكن استرجاعه.',
  saveAndDelete: 'حفظ التصحيح وحذف التقييم',
  evaluatedMeanwhile: 'كُتب تقييم لهذا الطالب أو عُدّل في هذه الأثناء، ولم تُحفظ الحالة.',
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
