// Built-in special days for the calendar: gift seasons plus the fixed-date public holidays of
// Thailand and Myanmar. Holidays that follow the moon (Makha Bucha, Visakha Bucha, Khao Phansa,
// Thadingyut and so on) move every year, so they are not listed here: add them on the calendar as
// a special day instead.

export type SpecialTag = 'All' | 'TH' | 'MM';
export interface SpecialDay { date: string; title: string; tag: SpecialTag }

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

// The n-th given weekday (0 = Sunday) of a month (month is 1 to 12).
function nthWeekday(y: number, month: number, weekday: number, n: number) {
  const first = new Date(y, month - 1, 1).getDay();
  return iso(y, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
}

export function specialDaysForYear(y: number): SpecialDay[] {
  const d = (m: number, day: number, title: string, tag: SpecialTag): SpecialDay => ({ date: iso(y, m, day), title, tag });
  return [
    d(1, 1, "New Year's Day", 'All'),
    d(1, 4, 'Independence Day', 'MM'),
    { date: nthWeekday(y, 1, 6, 2), title: "Children's Day", tag: 'TH' },
    d(2, 12, 'Union Day', 'MM'),
    d(2, 14, "Valentine's Day", 'All'),
    d(3, 2, "Peasants' Day", 'MM'),
    d(3, 27, 'Armed Forces Day', 'MM'),
    d(4, 6, 'Chakri Memorial Day', 'TH'),
    d(4, 13, 'Songkran', 'TH'),
    d(4, 14, 'Songkran', 'TH'),
    d(4, 15, 'Songkran', 'TH'),
    d(4, 13, 'Thingyan', 'MM'),
    d(4, 14, 'Thingyan', 'MM'),
    d(4, 15, 'Thingyan', 'MM'),
    d(4, 16, 'Thingyan', 'MM'),
    d(4, 17, 'Myanmar New Year', 'MM'),
    d(5, 1, 'Labour Day', 'All'),
    d(5, 4, 'Coronation Day', 'TH'),
    { date: nthWeekday(y, 5, 0, 2), title: "Mother's Day (international)", tag: 'All' },
    d(6, 3, "Queen Suthida's Birthday", 'TH'),
    { date: nthWeekday(y, 6, 0, 3), title: "Father's Day (international)", tag: 'All' },
    d(7, 19, "Martyrs' Day", 'MM'),
    d(7, 28, "King's Birthday", 'TH'),
    d(8, 12, "Mother's Day", 'TH'),
    d(10, 23, 'Chulalongkorn Day', 'TH'),
    d(12, 5, "Father's Day", 'TH'),
    d(12, 10, 'Constitution Day', 'TH'),
    d(12, 25, 'Christmas Day', 'All'),
    d(12, 31, "New Year's Eve", 'All'),
  ];
}
