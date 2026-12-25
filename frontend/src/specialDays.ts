// Built-in special days for the calendar: gift seasons (love and couples, family and friends)
// plus the fixed-date public holidays of Thailand and Myanmar. A star (★) marks the biggest gift
// days. Holidays that follow the moon (Makha Bucha, Visakha Bucha, Khao Phansa, Thadingyut and so
// on) move every year, so they are only listed for the years whose dates are known (see below);
// for other years add them on the calendar as a special day instead.

export type SpecialTag = 'All' | 'TH' | 'MM' | 'JP';
export interface SpecialDay { date: string; title: string; tag: SpecialTag }

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;

// The n-th given weekday (0 = Sunday) of a month (month is 1 to 12).
function nthWeekday(y: number, month: number, weekday: number, n: number) {
  const first = new Date(y, month - 1, 1).getDay();
  return iso(y, month, 1 + ((weekday - first + 7) % 7) + (n - 1) * 7);
}

export function specialDaysForYear(y: number): SpecialDay[] {
  // star = one of the biggest gift days, shown with a ★.
  const d = (m: number, day: number, title: string, tag: SpecialTag, star = false): SpecialDay => ({
    date: iso(y, m, day), title: star ? `★ ${title}` : title, tag,
  });
  // Moon-based days: only the dates known for 2027 are built in.
  const moon: SpecialDay[] = y === 2027
    ? [
        d(10, 14, 'Thadingyut (respect to parents and elders)', 'MM', true),
        d(10, 15, 'Thadingyut (respect to parents and elders)', 'MM', true),
        d(10, 16, 'Thadingyut (respect to parents and elders)', 'MM', true),
        d(11, 13, 'Full Moon of Tazaungmone', 'MM'),
      ]
    : [];
  return [
    d(1, 1, "New Year's Day", 'All'),
    d(1, 21, 'National Hugging Day', 'All'),
    d(3, 8, "International Women's Day", 'All'),
    d(3, 14, 'White Day (men return Valentine gifts)', 'JP', true),
    d(4, 10, 'Siblings Day', 'All'),
    d(5, 20, '"520" Day (I love you)', 'All'),
    d(6, 8, 'Best Friends Day', 'All'),
    d(7, 7, 'Tanabata (two lovers separated by distance)', 'JP'),
    d(7, 30, 'International Friendship Day', 'All'),
    d(8, 1, 'National Girlfriend Day', 'All', true),
    { date: nthWeekday(y, 9, 1, 3), title: 'Respect for the Aged Day', tag: 'JP' },
    d(10, 3, 'National Boyfriend Day', 'All', true),
    d(11, 22, 'Good Couples Day', 'JP'),
    d(12, 3, 'Sweater Day', 'All'),
    d(1, 4, 'Independence Day', 'MM'),
    { date: nthWeekday(y, 1, 6, 2), title: "Children's Day", tag: 'TH' },
    d(2, 12, 'Union Day', 'MM'),
    d(2, 14, "Valentine's Day", 'All', true),
    d(3, 2, "Peasants' Day", 'MM'),
    d(3, 27, 'Armed Forces Day', 'MM'),
    d(4, 6, 'Chakri Memorial Day', 'TH'),
    d(4, 13, 'Songkran', 'TH'),
    d(4, 14, 'Songkran', 'TH'),
    d(4, 15, 'Songkran', 'TH'),
    d(4, 13, 'Thingyan', 'MM', true),
    d(4, 14, 'Thingyan', 'MM', true),
    d(4, 15, 'Thingyan', 'MM', true),
    d(4, 16, 'Thingyan', 'MM', true),
    d(4, 17, 'Myanmar New Year', 'MM'),
    d(5, 1, 'Labour Day', 'All'),
    d(5, 4, 'Coronation Day', 'TH'),
    { date: nthWeekday(y, 5, 0, 2), title: "★ Mother's Day (Japan and international)", tag: 'All' },
    d(6, 3, "Queen Suthida's Birthday", 'TH'),
    { date: nthWeekday(y, 6, 0, 3), title: "Father's Day (Japan and international)", tag: 'All' },
    d(7, 19, "Martyrs' Day", 'MM'),
    d(7, 28, "King's Birthday", 'TH'),
    d(8, 12, "Mother's Day", 'TH', true),
    d(10, 23, 'Chulalongkorn Day', 'TH'),
    d(12, 5, "Father's Day", 'TH'),
    d(12, 10, 'Constitution Day', 'TH'),
    d(12, 24, "Christmas Eve (a big couples' night in Japan)", 'JP', true),
    d(12, 25, 'Christmas Day', 'All', true),
    d(12, 31, "New Year's Eve", 'All'),
    ...moon,
  ];
}
