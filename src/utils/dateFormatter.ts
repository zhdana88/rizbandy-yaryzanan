export const LTR_ISOLATE = '\u2066';
export const POP_DIRECTIONAL_ISOLATE = '\u2069';

export const KURDISH_DAY_NAMES = [
  'یەکشەممە',
  'دووشەممە',
  'سێشەممە',
  'چوارشەممە',
  'پێنجشەممە',
  'هەینی',
  'شەممە',
];

export const KURDISH_MONTH_NAMES = [
  'کانوونی دووەم',
  'شوبات',
  'ئازار',
  'نیسان',
  'ئایار',
  'حوزەیران',
  'تەممووز',
  'ئاب',
  'ئەیلوول',
  'تشرینی یەکەم',
  'تشرینی دووەم',
  'کانوونی یەکەم',
];

export const isolateLtr = (value: string | number): string =>
  `${LTR_ISOLATE}${value}${POP_DIRECTIONAL_ISOLATE}`;

export const parseDate = (input?: Date | string): Date => {
  if (input === undefined) return new Date();
  if (input instanceof Date) return input;
  if (!input) return new Date(Number.NaN);

  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
  const slashMatch = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input);
  let date: Date;

  if (isoMatch) {
    date = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (
      date.getFullYear() !== Number(isoMatch[1]) ||
      date.getMonth() !== Number(isoMatch[2]) - 1 ||
      date.getDate() !== Number(isoMatch[3])
    ) return new Date(Number.NaN);
    return date;
  }

  if (slashMatch) {
    date = new Date(Number(slashMatch[3]), Number(slashMatch[2]) - 1, Number(slashMatch[1]));
    if (
      date.getFullYear() !== Number(slashMatch[3]) ||
      date.getMonth() !== Number(slashMatch[2]) - 1 ||
      date.getDate() !== Number(slashMatch[1])
    ) return new Date(Number.NaN);
    return date;
  }

  return new Date(input);
};

export const formatIsoDate = (input?: Date | string): string => {
  const date = parseDate(input);
  if (Number.isNaN(date.getTime())) return typeof input === 'string' ? input : '';
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};

export const formatIsolatedIsoDate = (input: string): string =>
  isolateLtr(input);

export const formatSlashDate = (input?: Date | string): string => {
  const date = parseDate(input);
  if (Number.isNaN(date.getTime())) return typeof input === 'string' && input ? isolateLtr(input) : '';
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return isolateLtr(`${dd}/${mm}/${yyyy}`);
};

export const formatKurdishDate = (input?: Date | string): string => {
  const date = parseDate(input);
  if (Number.isNaN(date.getTime())) return typeof input === 'string' && input ? isolateLtr(input) : '';
  const dayName = KURDISH_DAY_NAMES[date.getDay()];
  const day = date.getDate();
  const monthName = KURDISH_MONTH_NAMES[date.getMonth()];
  const year = date.getFullYear();
  return `${dayName}، ${isolateLtr(day)}ی ${monthName}ی ${isolateLtr(year)}`;
};
