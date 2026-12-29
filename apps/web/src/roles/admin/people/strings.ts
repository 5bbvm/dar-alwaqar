// The strings of the people pages, loaded with them (D-117). Approved with the Phase 1 screens.
export const peopleStrings = {
  search: 'بحث بالاسم',
  searchPlaceholder: 'اسم الشخص',
  kinds: {
    students: 'طلاب',
    parents: 'أولياء أمور',
    teachers: 'معلمون',
    admins: 'إدارة',
  },
  empty: {
    students: 'لا يوجد طلاب بعد.',
    parents: 'لا يوجد أولياء أمور بعد.',
    teachers: 'لا يوجد معلمون بعد.',
  },
  noMatch: 'لا توجد نتائج لهذا الاسم.',
  awaiting: 'لم يدخل بعد',
  awaitingCount: (count: number) => `لم يدخل بعد: ${count}`,
  disabled: 'معطّل',
  more: 'عرض المزيد',
  roles: 'الأدوار',
} as const;
