// The strings of one student's evaluation, loaded with its page (D-117, T2.4, screens 6 and 53).
import { counted } from '../../../platform/i18n/count.ts';

const letters = {
  one: 'حرف واحد',
  two: 'حرفان',
  few: 'أحرف',
  many: 'حرفًا',
  other: 'حرف',
} as const;

export const evaluationStrings = {
  title: 'التقييم',
  place: (index: number, count: number) => `${index} من ${count}`,
  subjects: { memorization: 'الحفظ', tajweed: 'التجويد', behavior: 'السلوك' },
  /** From the best, 1, to 4. */
  grades: ['ممتاز', 'جيد جدًا', 'جيد', 'يحتاج متابعة'],
  noGrade: 'بلا تقدير',
  note: 'ملاحظة (اختيارية)',
  noteShown: 'ملاحظة',
  readers: 'يراها ولي الأمر ومعلمو الشعبة وإدارة المركز.',
  guidance: 'يُرجى عدم كتابة أمور صحية أو عائلية.',
  remaining: (count: number) => `باقٍ ${counted(count, letters)}.`,
  tooLong: (count: number) => `النص أطول من المسموح به. الزيادة: ${counted(count, letters)}.`,
  assignment: 'الواجب القادم',
  assignmentStays: 'يبقى الواجب الحالي ما لم يُكتب غيره.',
  assignmentUnavailable: 'تعذّر عرض الواجب الحالي الآن. ما يُكتب هنا يحلّ محلّه.',
  noteUnavailable: 'تعذّر عرض ملاحظة هذا التقييم الآن، فلا يمكن تعديله.',
  empty: 'يبقى في التقييم المحفوظ تقدير واحد أو ملاحظة على الأقل.',
  savedNow: (value: string) => `المحفوظ الآن: ${value}`,
  nothing: 'لا شيء',
  save: 'حفظ',
  saveNext: 'حفظ والتالي',
  saveChange: 'حفظ التعديل',
  skip: 'تخطٍّ',
  // What came back.
  // The evaluation, the assignment, or both.
  saved: 'تم الحفظ.',
  // The answer may be all that was lost.
  offline: 'تعذّر الاتصال، ولم يتأكّد الحفظ. ما كُتب باقٍ ما دامت هذه الصفحة مفتوحة.',
  // By a colleague, or by this teacher when the answer was lost.
  changed: 'تغيّر المحفوظ في هذه الأثناء، ولم يكتمل الحفظ. يُرجى المراجعة ثم الحفظ من جديد.',
  closed: 'انتهت مهلة التعديل (48 ساعة). التعديل الآن من إدارة المركز.',
  notAttended: 'لم يحضر هذا الطالب الحصة، فلا تقييم له فيها.',
  none: 'لم يُكتب تقييم لهذا الطالب في هذه الحصة.',
  // Leaving with something that was not saved.
  leaveTitle: 'الخروج دون حفظ؟',
  leaveBody: 'لم يُحفظ ما كُتب في هذه الصفحة، وسيُفقد.',
  leave: 'خروج دون حفظ',
} as const;
