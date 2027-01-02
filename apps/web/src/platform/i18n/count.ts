// Counted words in Arabic (T2.2, T2.4): the noun changes with the number.
const plural = new Intl.PluralRules('ar');
type Forms = Readonly<Record<'one' | 'two' | 'few' | 'many' | 'other', string>>;
/** «طالب واحد», «طالبان», «24 طالبًا». */
export const counted = (count: number, forms: Forms): string => {
  const form = plural.select(count);
  const words = forms[form === 'zero' ? 'other' : form];
  return form === 'one' || form === 'two' ? words : `${count} ${words}`;
};
