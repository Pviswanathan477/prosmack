export interface Holiday { date: string; name: string; kind: 'weekend' | 'govt' | 'festival' | 'company'; source: string }

const TN_SOURCE = 'Tamil Nadu Govt G.O.';

/**
 * Tamil Nadu Government public holidays (state G.O. list), named the Tamil calendar way.
 * 'bank' entries are bank-only closures: shown on the calendar, but not an office holiday.
 * Add next year's list here when the Tamil Nadu Government publishes it (usually Oct–Nov).
 */
const TAMIL_NADU: Record<string, [string, string, ('bank')?][]> = {
  '2026': [
    ['2026-12-25', 'Christmas · கிறிஸ்துமஸ்'],
  ],
  '2027': [
    ['2027-01-01', "New Year's Day · ஆங்கிலப் புத்தாண்டு"],
    ['2027-01-15', 'Pongal · தைப் பொங்கல்'],
    ['2027-01-16', 'Thiruvalluvar Day · திருவள்ளுவர் தினம்'],
    ['2027-01-17', 'Uzhavar Thirunal · உழவர் திருநாள்'],
    ['2027-01-22', 'Thaipoosam · தைப்பூசம்'],
    ['2027-01-26', 'Republic Day · குடியரசு தினம்'],
    ['2027-03-10', 'Ramzan (Id-ul-Fitr) · ரம்ஜான்'],
    ['2027-03-26', 'Good Friday · புனித வெள்ளி'],
    ['2027-04-01', 'Annual closing of bank accounts (banks only)', 'bank'],
    ['2027-04-07', 'Telugu New Year · தெலுங்கு வருடப் பிறப்பு'],
    ['2027-04-14', 'Tamil New Year & Dr. Ambedkar Birthday · தமிழ்ப் புத்தாண்டு'],
    ['2027-04-19', 'Mahaveer Jayanthi · மகாவீர் ஜெயந்தி'],
    ['2027-05-01', 'May Day · மே தினம்'],
    ['2027-05-17', 'Bakrid · பக்ரீத்'],
    ['2027-06-15', 'Muharram · மொஹரம்'],
    ['2027-08-15', 'Independence Day & Milad-un-Nabi · சுதந்திர தினம்'],
    ['2027-08-25', 'Krishna Jayanthi · கிருஷ்ண ஜெயந்தி'],
    ['2027-09-04', 'Vinayagar Chathurthi · விநாயகர் சதுர்த்தி'],
    ['2027-10-02', 'Gandhi Jayanthi · காந்தி ஜெயந்தி'],
    ['2027-10-08', 'Ayudha Poojai · ஆயுத பூஜை'],
    ['2027-10-09', 'Vijayadasami · விஜயதசமி'],
    ['2027-10-28', 'Deepavali · தீபாவளி'],
    ['2027-12-25', 'Christmas · கிறிஸ்துமஸ்'],
  ],
};

/** Holidays between start and end (inclusive): every Sunday plus the Tamil Nadu Government list. */
export async function holidaysBetween(start: string, end: string): Promise<{ holidays: Holiday[]; listed: boolean }> {
  const out: Holiday[] = [];
  const d = new Date(start + 'T12:00:00Z');
  for (; d.toISOString().slice(0, 10) <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() === 0) out.push({ date: d.toISOString().slice(0, 10), name: 'Sunday – weekend holiday', kind: 'weekend', source: 'Weekly off' });
  }
  const years = [...new Set([start.slice(0, 4), end.slice(0, 4)])];
  for (const y of years) {
    for (const [date, name, bank] of TAMIL_NADU[y] ?? []) {
      if (date >= start && date <= end) out.push({ date, name, kind: bank ? 'festival' : 'govt', source: TN_SOURCE });
    }
  }
  out.sort((a, b) => a.date.localeCompare(b.date));
  return { holidays: out, listed: years.every((y) => !!TAMIL_NADU[y]) };
}
