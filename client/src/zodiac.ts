// Zodiac signs for the login form (BUILD_BRIEF §16.1): computed live from
// day + month while the player types, and the server stores the same key on
// the profile. Keys match `zodiacOf` in server/src/actions.ts.

export interface ZodiacInfo {
  key: string;
  glyph: string;
  vi: string;
  en: string;
  rangeVi: string;
  rangeEn: string;
}

export const ZODIACS: ZodiacInfo[] = [
  { key: "capricorn", glyph: "♑", vi: "Ma Kết", en: "Capricorn", rangeVi: "22/12 – 19/1", rangeEn: "Dec 22 – Jan 19" },
  { key: "aquarius", glyph: "♒", vi: "Bảo Bình", en: "Aquarius", rangeVi: "20/1 – 18/2", rangeEn: "Jan 20 – Feb 18" },
  { key: "pisces", glyph: "♓", vi: "Song Ngư", en: "Pisces", rangeVi: "19/2 – 20/3", rangeEn: "Feb 19 – Mar 20" },
  { key: "aries", glyph: "♈", vi: "Bạch Dương", en: "Aries", rangeVi: "21/3 – 19/4", rangeEn: "Mar 21 – Apr 19" },
  { key: "taurus", glyph: "♉", vi: "Kim Ngưu", en: "Taurus", rangeVi: "20/4 – 20/5", rangeEn: "Apr 20 – May 20" },
  { key: "gemini", glyph: "♊", vi: "Song Tử", en: "Gemini", rangeVi: "21/5 – 20/6", rangeEn: "May 21 – Jun 20" },
  { key: "cancer", glyph: "♋", vi: "Cự Giải", en: "Cancer", rangeVi: "21/6 – 22/7", rangeEn: "Jun 21 – Jul 22" },
  { key: "leo", glyph: "♌", vi: "Sư Tử", en: "Leo", rangeVi: "23/7 – 22/8", rangeEn: "Jul 23 – Aug 22" },
  { key: "virgo", glyph: "♍", vi: "Xử Nữ", en: "Virgo", rangeVi: "23/8 – 22/9", rangeEn: "Aug 23 – Sep 22" },
  { key: "libra", glyph: "♎", vi: "Thiên Bình", en: "Libra", rangeVi: "23/9 – 22/10", rangeEn: "Sep 23 – Oct 22" },
  { key: "scorpio", glyph: "♏", vi: "Bọ Cạp", en: "Scorpio", rangeVi: "23/10 – 21/11", rangeEn: "Oct 23 – Nov 21" },
  { key: "sagittarius", glyph: "♐", vi: "Nhân Mã", en: "Sagittarius", rangeVi: "22/11 – 21/12", rangeEn: "Nov 22 – Dec 21" },
];

const BY_KEY = new Map(ZODIACS.map((z) => [z.key, z]));

/** Same boundary table the server uses. */
export function zodiacFor(day: number, month: number): ZodiacInfo | null {
  if (!day || !month || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const cutoffs: Array<[number, string, string]> = [
    [19, "capricorn", "aquarius"], [18, "aquarius", "pisces"], [20, "pisces", "aries"],
    [19, "aries", "taurus"], [20, "taurus", "gemini"], [20, "gemini", "cancer"],
    [22, "cancer", "leo"], [22, "leo", "virgo"], [22, "virgo", "libra"],
    [22, "libra", "scorpio"], [21, "scorpio", "sagittarius"], [21, "sagittarius", "capricorn"],
  ];
  const row = cutoffs[month - 1];
  if (!row) return null;
  return BY_KEY.get(day <= row[0] ? row[1] : row[2]) ?? null;
}

export function zodiacByKey(key: string): ZodiacInfo | null {
  return BY_KEY.get(key) ?? null;
}

export function daysInMonth(month: number, year: number): number {
  if (!month || month < 1 || month > 12) return 31;
  return [31, (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1] ?? 31;
}
