import {
  formatIsoDate,
  formatKurdishDate,
  formatSlashDate,
  KURDISH_DAY_NAMES,
  KURDISH_MONTH_NAMES,
} from './dateFormatter';

export { KURDISH_DAY_NAMES, KURDISH_MONTH_NAMES };

export const getTodayISODate = (): string => formatIsoDate();

export const formatLiveKurdishFullDate = (inputDate?: Date | string): string =>
  formatKurdishDate(inputDate);

export const formatStandardDate = (inputDate?: Date | string): string =>
  formatSlashDate(inputDate);

export const getTodayLiveDetails = () => {
  const now = new Date();
  const dayIndex = now.getDay();
  const dayName = KURDISH_DAY_NAMES[dayIndex];
  const dayNumber = now.getDate();
  const monthIndex = now.getMonth();
  const monthName = KURDISH_MONTH_NAMES[monthIndex];
  const year = now.getFullYear();

  return {
    dateObj: now,
    dayIndex,
    dayName,
    dayNumber,
    monthIndex,
    monthName,
    year,
    isoDate: formatIsoDate(now),
    fullKurdish: formatKurdishDate(now),
    standardDate: formatSlashDate(now),
  };
};
