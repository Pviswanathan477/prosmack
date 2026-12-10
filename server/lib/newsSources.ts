import type { NewsDesk, NewsLang } from '../../shared/types.js';

/**
 * Where the newsroom pulls stories from, beyond the per-desk Google News searches.
 *
 * Every outlet is fetched two ways:
 *  - `site`: a Google News search restricted to that outlet's domain (same RSS format the newsroom already
 *    relies on, so it is the dependable path), and
 *  - `rss`: the outlet's own RSS feed(s), best effort — a feed that moves or fails is skipped silently.
 * Stories from these mixed feeds are sorted into the app's six desks by `classifyDesk`; anything that fits
 * none of them (cinema, sports, crime…) is left out, because the newsroom only covers those genres.
 */
export interface NewsSource { name: string; lang: NewsLang; site?: string; rss?: string[]; /** Force every story into this desk. */ desk?: NewsDesk; /** Failures aren't reported as feed errors. */ optional?: boolean }

export const NEWS_SOURCES: NewsSource[] = [
  // Official Tamil Nadu government sources → TN Govt desk (Google News only indexes some of these; see Sources panel).
  { name: 'TNDIPR', lang: 'ta', site: 'tndipr.gov.in', desk: 'tn_govt', optional: true },
  { name: 'TNDIPR', lang: 'en', site: 'tndipr.gov.in', desk: 'tn_govt', optional: true },
  { name: 'TN Govt Portal', lang: 'ta', site: 'tn.gov.in', desk: 'tn_govt', optional: true },
  { name: 'TN Govt Portal', lang: 'en', site: 'tn.gov.in', desk: 'tn_govt', optional: true },
  { name: 'PIB Chennai', lang: 'en', site: 'pib.gov.in', optional: true },
  // Tamil
  { name: 'Vikatan', lang: 'ta', site: 'vikatan.com', rss: ['https://www.vikatan.com/stories.rss'] },
  { name: 'Daily Thanthi', lang: 'ta', site: 'dailythanthi.com', rss: ['https://www.dailythanthi.com/stories.rss'] },
  { name: 'Dinakaran', lang: 'ta', site: 'dinakaran.com', rss: ['https://www.dinakaran.com/feed/'] },
  { name: 'Dinamani', lang: 'ta', site: 'dinamani.com', rss: ['https://www.dinamani.com/stories.rss'] },
  { name: 'Dinamalar', lang: 'ta', site: 'dinamalar.com' },
  { name: 'Hindu Tamil Thisai', lang: 'ta', site: 'hindutamil.in' },
  { name: 'Puthiya Thalaimurai', lang: 'ta', site: 'puthiyathalaimurai.com', rss: ['https://www.puthiyathalaimurai.com/stories.rss'] },
  { name: 'Maalaimalar', lang: 'ta', site: 'maalaimalar.com', rss: ['https://www.maalaimalar.com/stories.rss'] },
  { name: 'News18 Tamil', lang: 'ta', site: 'tamil.news18.com' },
  { name: 'Oneindia Tamil', lang: 'ta', site: 'tamil.oneindia.com', rss: ['https://tamil.oneindia.com/rss/feeds/tamil-news-fb.xml'] },
  { name: 'BBC Tamil', lang: 'ta', site: 'bbc.com/tamil', rss: ['https://feeds.bbci.co.uk/tamil/rss.xml'] },
  { name: 'Samayam Tamil', lang: 'ta', site: 'tamil.samayam.com', rss: ['https://tamil.samayam.com/rssfeedstopstories.cms'] },
  { name: 'Indian Express Tamil', lang: 'ta', site: 'tamil.indianexpress.com', rss: ['https://tamil.indianexpress.com/feed/'] },
  { name: 'Nakkheeran', lang: 'ta', site: 'nakkheeran.in' },
  { name: 'Kalaignar Seithigal', lang: 'ta', site: 'kalaignarseithigal.com' },
  { name: 'Polimer News', lang: 'ta', site: 'polimernews.com' },
  { name: 'Sun News', lang: 'ta', site: 'sunnews.in' },
  // English
  { name: 'The Hindu', lang: 'en', site: 'thehindu.com', rss: ['https://www.thehindu.com/news/national/tamil-nadu/feeder/default.rss', 'https://www.thehindu.com/business/feeder/default.rss'] },
  { name: 'DT Next', lang: 'en', site: 'dtnext.in', rss: ['https://www.dtnext.in/stories.rss'] },
  { name: 'The New Indian Express', lang: 'en', site: 'newindianexpress.com', rss: ['https://www.newindianexpress.com/stories.rss'] },
  { name: 'Times of India', lang: 'en', site: 'timesofindia.indiatimes.com', rss: ['https://timesofindia.indiatimes.com/rssfeeds/2950623.cms'] },
  { name: 'Indian Express', lang: 'en', site: 'indianexpress.com', rss: ['https://indianexpress.com/section/india/feed/'] },
  { name: 'NDTV', lang: 'en', site: 'ndtv.com' },
  { name: 'Hindustan Times', lang: 'en', site: 'hindustantimes.com' },
  { name: 'Mint', lang: 'en', site: 'livemint.com', rss: ['https://www.livemint.com/rss/news'] },
  { name: 'Economic Times', lang: 'en', site: 'economictimes.indiatimes.com', rss: ['https://economictimes.indiatimes.com/rssfeedstopstories.cms'] },
  { name: 'Business Standard', lang: 'en', site: 'business-standard.com' },
  { name: 'Moneycontrol', lang: 'en', site: 'moneycontrol.com' },
  { name: 'The News Minute', lang: 'en', site: 'thenewsminute.com' },
];

export function siteSearchUrl(site: string, lang: NewsLang): string {
  const q = encodeURIComponent(`site:${site} when:1d`);
  return lang === 'ta'
    ? `https://news.google.com/rss/search?q=${q}&hl=ta&gl=IN&ceid=IN:ta`
    : `https://news.google.com/rss/search?q=${q}&hl=en-IN&gl=IN&ceid=IN:en`;
}

// ── genre classifier ─────────────────────────────────────────
// Tamil terms match as substrings (Tamil adds suffixes: திமுகவின், முதல்வரின்…), English terms as whole words.
// Each hit scores 1 (2 for strong terms marked with !). The highest-scoring desk wins; no hit → not in any genre.
type Rules = { ta: string[]; en: string[] };
const RULES: Record<NewsDesk, Rules> = {
  tn_govt: {
    ta: ['!அரசாணை', '!செய்தி வெளியீடு', '!செய்திக் குறிப்பு', '!அரசு அறிவிப்பு', '!அரசு உத்தரவு', '!அறிவிப்பு வெளியீடு', '!அரசிதழ்', '!டிஎன்பிஎஸ்சி', '!ஒப்பந்தப்புள்ளி', '!அடிக்கல் நாட்டி', '!தொடங்கி வைத்தார்', '!திறந்து வைத்தார்', '!விண்ணப்பிக்கலாம்', '!உரிமைத் தொகை', '!நிவாரண நிதி', '!நிவாரணத் தொகை',
      'திட்டம் தொடக்கம்', 'புதிய திட்டம்', 'அரசுப் பணி', 'ஆட்சேர்ப்பு', 'காலிப்பணியிட', 'கலந்தாய்வு', 'மானியம்', 'உதவித்தொகை', 'நலத்திட்ட உதவி', 'பணி நியமன ஆணை', 'இடமாற்றம்', 'ஐஏஎஸ் அதிகாரிகள்'],
    en: ['!G.O.', '!GO issued', '!government order', '!TNDIPR', '!press release', '!TNPSC', '!gazette', '!tender', '!foundation stone', '!inaugurated', '!inaugurates', '!ex gratia', '!relief fund', '!solatium', '!recruitment notification', '!applications invited',
      'scheme', 'launches scheme', 'announces', 'sanctioned', 'allocated', 'IAS officers transferred', 'transferred', 'subsidy', 'scholarship', 'welfare assistance', 'appointment orders', 'notification'],
  },
  tn_politics: {
    ta: ['!திமுக', '!அதிமுக', '!தவெக', '!ஸ்டாலின்', '!உதயநிதி', '!எடப்பாடி', '!பழனிசாமி', '!அண்ணாமலை', '!சீமான்', '!நாம் தமிழர்', '!பாமக', '!அன்புமணி', '!ராமதாஸ்', '!விசிக', '!திருமாவளவன்', '!தேமுதிக', '!பிரேமலதா', '!ஓபிஎஸ்', '!பன்னீர்செல்வம்', '!டிடிவி', '!அமமுக', '!நயினார்',
      'தவெக தலைவர் விஜய்', 'முதல்வர்', 'முதலமைச்சர்', 'தமிழக அரசு', 'தமிழ்நாடு அரசு', 'சட்டப்பேரவை', 'சட்டமன்ற', 'ஆளுநர்', 'அமைச்சர்', 'மாவட்ட ஆட்சியர்', 'மாநகராட்சி', 'மேயர்', 'கூட்டணி', 'தேர்தல்', 'சட்டமன்றத் தேர்தல்', 'அரசியல்', 'தொகுதி', 'மக்கள் நலத் திட்ட', 'அரசாணை'],
    en: ['!DMK', '!AIADMK', '!TVK', '!Stalin', '!Udhayanidhi', '!Edappadi', '!Palaniswami', '!EPS', '!Annamalai', '!Seeman', '!NTK', '!PMK', '!Anbumani', '!Ramadoss', '!VCK', '!Thirumavalavan', '!DMDK', '!AMMK', '!Nainar', '!Tamil Nadu government', '!TN government', '!TN Assembly',
      'Tamil Nadu', 'Chief Minister', 'Chennai Corporation', 'Governor Ravi', 'Vijay', 'Assembly', 'Minister', 'Collector', 'Puducherry'],
  },
  india_politics: {
    ta: ['!மோடி', '!பிரதமர்', '!நாடாளுமன்ற', '!மக்களவை', '!மாநிலங்களவை', '!ராகுல்', '!காங்கிரஸ்', '!அமித் ஷா', '!அமித்ஷா', '!தேர்தல் ஆணைய', '!மத்திய அரசு', '!மத்திய அமைச்சர்', 'பாஜக', 'உச்ச நீதிமன்ற', 'குடியரசுத் தலைவர்', 'ஜனாதிபதி', 'கார்கே', 'மம்தா', 'கெஜ்ரிவால்', 'நிதிஷ்', 'சந்திரபாபு', 'சித்தராமையா', 'ரேவந்த்', 'பினராயி'],
    en: ['!Modi', '!Prime Minister', '!Parliament', '!Lok Sabha', '!Rajya Sabha', '!Rahul Gandhi', '!Congress', '!Amit Shah', '!Election Commission', '!Union Minister', '!Centre', 'BJP', 'Supreme Court', 'President Murmu', 'Kharge', 'Mamata', 'Kejriwal', 'Nitish', 'Naidu', 'Siddaramaiah', 'Revanth', 'Pinarayi', 'INDIA bloc', 'NDA'],
  },
  geopolitics: {
    ta: ['!அமெரிக்க', '!சீனா', '!சீன ', '!ரஷ்ய', '!உக்ரைன்', '!இஸ்ரேல்', '!காசா', '!ஈரான்', '!பாகிஸ்தான்', '!இலங்கை', '!வங்கதேச', '!டிரம்ப்', '!ட்ரம்ப்', '!புதின்', '!ஐ.நா', '!ஐநா', '!நேட்டோ', 'வெளியுறவு', 'போர் நிறுத்த', 'தூதர்', 'சர்வதேச', 'உலக நாடுகள்', 'நேபாள', 'மியான்மர்', 'ஆப்கான்', 'ஜப்பான்', 'பிரிட்டன்', 'ஐரோப்பி', 'மாலத்தீவு', 'ஜெய்சங்கர்'],
    en: ['!US', '!China', '!Russia', '!Ukraine', '!Israel', '!Gaza', '!Iran', '!Pakistan', '!Sri Lanka', '!Bangladesh', '!Trump', '!Putin', '!UN', '!NATO', '!G20', 'foreign policy', 'diplomat', 'ceasefire', 'Nepal', 'Myanmar', 'Afghanistan', 'Japan', 'UK', 'Europe', 'Maldives', 'Jaishankar', 'MEA', 'bilateral', 'summit'],
  },
  economy: {
    ta: ['!பொருளாதார', '!ரிசர்வ் வங்கி', '!ரெப்போ', '!பணவீக்க', '!ஜிடிபி', '!ஜிஎஸ்டி', '!பட்ஜெட்', '!நிதிநிலை அறிக்கை', '!வட்டி விகித', 'வரி விதிப்பு', 'வருமான வரி', 'ரூபாய் மதிப்பு', 'தங்கம் விலை', 'தங்க விலை', 'வெள்ளி விலை', 'பெட்ரோல் விலை', 'டீசல் விலை', 'விலைவாசி', 'ஏற்றுமதி', 'இறக்குமதி', 'நிதி அமைச்சர்', 'நிர்மலா', 'வேலைவாய்ப்பின்மை', 'கடன்'],
    en: ['!economy', '!economic', '!RBI', '!repo rate', '!inflation', '!GDP', '!GST', '!Budget', '!interest rate', '!fiscal', 'income tax', 'tax', 'rupee', 'gold price', 'gold rate', 'silver price', 'petrol price', 'fuel price', 'exports', 'imports', 'Finance Minister', 'Sitharaman', 'unemployment', 'monetary', 'growth', 'tariff'],
  },
  business: {
    ta: ['!பங்குச்சந்தை', '!பங்குச் சந்தை', '!சென்செக்ஸ்', '!நிஃப்டி', '!நிப்டி', '!ஐபிஓ', '!நிறுவன', '!தொழிற்சாலை', '!முதலீடு', '!ஸ்டார்ட்அப்', 'வணிக', 'வர்த்தக', 'ஒப்பந்தம்', 'டாடா', 'அதானி', 'ரிலையன்ஸ்', 'அம்பானி', 'இன்ஃபோசிஸ்', 'விற்பனை', 'லாபம்', 'உற்பத்தி', 'வேலைவாய்ப்பு', 'தொழில் முனைவோர்', 'சிறு குறு'],
    en: ['!stock market', '!Sensex', '!Nifty', '!IPO', '!shares', '!startup', '!startups', '!investment', '!acquisition', '!merger', '!earnings', 'company', 'companies', 'business', 'Tata', 'Adani', 'Reliance', 'Ambani', 'Infosys', 'TCS', 'Wipro', 'HCL', 'Foxconn', 'plant', 'factory', 'MSME', 'profit', 'revenue', 'funding', 'deal', 'jobs', 'retail', 'brand'],
  },
  technology: {
    ta: ['!தொழில்நுட்ப', '!செயற்கை நுண்ணறிவு', '!ஏஐ', '!ஸ்மார்ட்போன்', '!இஸ்ரோ', '!செயற்கைக்கோள்', '!சைபர்', '!ககன்யான்', '!சந்திரயான்', 'மொபைல்', 'இணைய', 'கூகுள்', 'ஆப்பிள்', 'ஐபோன்', 'வாட்ஸ்அப்', 'மைக்ரோசாப்ட்', 'எலான் மஸ்க்', 'ஓபன்ஏஐ', 'சாட்ஜிபிடி', 'யுபிஐ', 'டிஜிட்டல்', 'மின்சார வாகன', '5ஜி', 'செமிகண்டக்டர்', 'ராக்கெட்', 'விண்வெளி'],
    en: ['!technology', '!tech', '!AI', '!artificial intelligence', '!smartphone', '!ISRO', '!satellite', '!cyber', '!semiconductor', '!chip', '!OpenAI', '!ChatGPT', '!Gemini', 'Google', 'Apple', 'iPhone', 'WhatsApp', 'Microsoft', 'Meta', 'Musk', 'UPI', 'digital', 'EV', 'electric vehicle', '5G', 'data centre', 'data center', 'software', 'app', 'robot', 'space', 'rocket', 'Gaganyaan'],
  },
};

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** An official act (GO, press release, inauguration) outweighs the politician named in it. */
const strongWeight = (desk: NewsDesk) => (desk === 'tn_govt' ? 3 : 2);
interface Compiled { desk: NewsDesk; re: RegExp; weight: number }
const COMPILED: Compiled[] = (Object.keys(RULES) as NewsDesk[]).flatMap((desk) => [
  ...RULES[desk].ta.map((t) => {
    const strong = t.startsWith('!');
    return { desk, re: new RegExp(escapeRe(strong ? t.slice(1) : t), 'u'), weight: strong ? strongWeight(desk) : 1 };
  }),
  ...RULES[desk].en.map((t) => {
    const strong = t.startsWith('!');
    const word = strong ? t.slice(1) : t;
    // Short all-caps acronyms (US, UN, AI, EV…) are matched case-sensitively so "us"/"ai" in prose don't count.
    const flags = /^[A-Z0-9]{2,3}$/.test(word) ? 'u' : 'iu';
    return { desk, re: new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(word)}(?![\\p{L}\\p{N}])`, flags), weight: strong ? strongWeight(desk) : 1 };
  }),
]);
const PRIORITY: NewsDesk[] = ['tn_govt', 'tn_politics', 'india_politics', 'economy', 'business', 'technology', 'geopolitics'];

/** Best-fitting desk for a headline (+ optional description), or null if it fits none of the genres. */
export function classifyDesk(title: string, description = ''): NewsDesk | null {
  const score: Partial<Record<NewsDesk, number>> = {};
  // The headline counts double: descriptions are often generic boilerplate.
  for (const [text, mult] of [[title, 2], [description.slice(0, 400), 1]] as const) {
    if (!text) continue;
    for (const c of COMPILED) if (c.re.test(text)) score[c.desk] = (score[c.desk] ?? 0) + c.weight * mult;
  }
  let best: NewsDesk | null = null;
  let bestScore = 0;
  for (const d of PRIORITY) { const s = score[d] ?? 0; if (s > bestScore) { best = d; bestScore = s; } }
  // A lone weak hit only in the description isn't enough evidence.
  return bestScore >= 2 ? best : null;
}
