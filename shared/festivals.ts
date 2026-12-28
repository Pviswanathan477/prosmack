/**
 * Festival look for the CRM. Outside these windows the app uses its normal theme.
 * Dates follow the Tamil Nadu Government holiday list (server/lib/holidays.ts).
 * Add each new year's windows here alongside that year's holiday list.
 */
export type FestivalStyle = 'christmas' | 'newyear' | 'pongal' | 'deepavali' | 'pooja' | 'eid' | 'national';

export interface FestivalWindow {
  style: FestivalStyle;
  /** Name shown in the banner, e.g. "Pongal". */
  name: string;
  /** Tamil name, shown next to the English one. */
  tamil?: string;
  /** The festival day itself (countdown runs to this date). */
  day: string;
  /** Theme shows from `start` to `end` inclusive (YYYY-MM-DD). `end` is the last holiday day: the normal theme returns the day after. */
  start: string;
  end: string;
}

export const FESTIVALS: FestivalWindow[] = [
  { style: 'christmas', name: 'Christmas', tamil: 'கிறிஸ்துமஸ்', day: '2026-12-25', start: '2026-12-15', end: '2026-12-25' },
  { style: 'newyear', name: 'New Year 2027', tamil: 'புத்தாண்டு', day: '2027-01-01', start: '2026-12-31', end: '2027-01-01' },
  { style: 'pongal', name: 'Pongal', tamil: 'தைப் பொங்கல்', day: '2027-01-15', start: '2027-01-12', end: '2027-01-17' },
  { style: 'national', name: 'Republic Day', tamil: 'குடியரசு தினம்', day: '2027-01-26', start: '2027-01-25', end: '2027-01-26' },
  { style: 'eid', name: 'Ramzan', tamil: 'ரம்ஜான்', day: '2027-03-10', start: '2027-03-08', end: '2027-03-10' },
  { style: 'pooja', name: 'Tamil New Year', tamil: 'தமிழ்ப் புத்தாண்டு', day: '2027-04-14', start: '2027-04-12', end: '2027-04-14' },
  { style: 'eid', name: 'Bakrid', tamil: 'பக்ரீத்', day: '2027-05-17', start: '2027-05-15', end: '2027-05-17' },
  { style: 'national', name: 'Independence Day', tamil: 'சுதந்திர தினம்', day: '2027-08-15', start: '2027-08-14', end: '2027-08-15' },
  { style: 'pooja', name: 'Vinayagar Chathurthi', tamil: 'விநாயகர் சதுர்த்தி', day: '2027-09-04', start: '2027-09-02', end: '2027-09-04' },
  { style: 'pooja', name: 'Ayudha Poojai & Vijayadasami', tamil: 'ஆயுத பூஜை', day: '2027-10-08', start: '2027-10-06', end: '2027-10-09' },
  { style: 'deepavali', name: 'Deepavali', tamil: 'தீபாவளி', day: '2027-10-28', start: '2027-10-24', end: '2027-10-28' },
  { style: 'christmas', name: 'Christmas', tamil: 'கிறிஸ்துமஸ்', day: '2027-12-25', start: '2027-12-15', end: '2027-12-25' },
  { style: 'newyear', name: 'New Year 2028', tamil: 'புத்தாண்டு', day: '2028-01-01', start: '2027-12-31', end: '2028-01-01' },
];

/** The festival whose window contains this date, or null for the normal theme. */
export function festivalOn(ymd: string): FestivalWindow | null {
  return FESTIVALS.find((f) => ymd >= f.start && ymd <= f.end) ?? null;
}
