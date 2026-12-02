import crypto from 'crypto';
import { NewsArticle, NewsCategory, NewsLanguage } from '../src/types.js';
import {
  filterDuplicateHeadlines,
  getNewsDayLabel,
  isTodayOrYesterday,
  isWithinTwoDayStorageWindow,
  sanitizeExternalUrl,
} from '../src/utils/crmLogic.js';

export interface DirectNewspaperFeed {
  id: string;
  paperName: string;
  domain: string;
  url: string;
  category: NewsCategory;
  language: NewsLanguage;
  /** True for broad/all-site feeds that must also pass a positive topic relevance match. */
  strictTopicMatch?: boolean;
}

interface CategoryEditorialTemplates {
  whyTemplate: (paperName: string) => string;
  opportunityTemplate: string;
  implicationsTemplate: string;
  defaultTags: string[];
}

const CATEGORY_TEMPLATES: Record<NewsCategory, CategoryEditorialTemplates> = {
  [NewsCategory.TAMIL_NADU]: {
    whyTemplate: (paper) =>
      `Reported directly by ${paper}, this Tamil Nadu political and governance development shapes state policy direction, party alliances, and public discourse across TN.`,
    opportunityTemplate:
      'Tamil Nadu public-affairs advisory, bilingual Tamil-English stakeholder communications, and regional policy alignment.',
    implicationsTemplate:
      'Influences TN alliance equations, Assembly priorities, district-level administration, and upcoming state electoral positioning.',
    defaultTags: ['TN Politics', 'Tamil Nadu', 'Governance'],
  },
  [NewsCategory.POLITICS]: {
    whyTemplate: (paper) =>
      `Reported directly by ${paper}, this Indian political development shapes national policy direction, parliamentary legislation, and state-centre coordination.`,
    opportunityTemplate:
      'Public-affairs advisory, strategic communication campaigns, and civic stakeholder engagement programs aligned with national policy shifts.',
    implicationsTemplate:
      'Influences national alliance alignments, parliamentary debates, constitutional rulings, and state-centre political dynamics.',
    defaultTags: ['India Politics', 'Parliament', 'Governance'],
  },
  [NewsCategory.INTERNATIONAL]: {
    whyTemplate: (paper) =>
      `Reported directly by ${paper}, this geopolitical development creates immediate ripple effects for global diplomacy, trade corridors, energy prices, and strategic alliances.`,
    opportunityTemplate:
      'Cross-border market risk planning, export brand positioning, and international trade compliance advisory.',
    implicationsTemplate:
      'Affects bilateral treaties, tariffs, foreign institutional flows, defence posture, and global supply-chain stability.',
    defaultTags: ['Geopolitics', 'Diplomacy', 'World'],
  },
  [NewsCategory.BUSINESS]: {
    whyTemplate: (paper) =>
      `Reported directly by ${paper}, this corporate and market movement signals shifting investor appetite, industry consolidation, and competitive positioning.`,
    opportunityTemplate:
      'Brand repositioning, enterprise B2B outreach, investor communication decks, and go-to-market campaigns for expanding companies.',
    implicationsTemplate:
      'Signals capital allocation trends, M&A momentum, market-share battles, and margin shifts across corporate sectors.',
    defaultTags: ['Business', 'Markets', 'Corporate'],
  },
  [NewsCategory.ECONOMY]: {
    whyTemplate: (paper) =>
      `Reported directly by ${paper}, this macroeconomic and fiscal update directly affects interest rates, taxation planning, inflation outlook, and enterprise budgets.`,
    opportunityTemplate:
      'Financial advisory content, compliance enablement, and budget-aligned pricing strategies for corporate and MSME clients.',
    implicationsTemplate:
      'Impacts borrowing costs, currency movement, consumer purchasing power, and fiscal policy expectations.',
    defaultTags: ['Economy', 'RBI & Policy', 'Macro'],
  },
  [NewsCategory.TECHNOLOGY]: {
    whyTemplate: (paper) =>
      `Reported directly by ${paper}, rapid advances in AI, semiconductors, space, and digital infrastructure are redefining enterprise competitiveness.`,
    opportunityTemplate:
      'AI workflow adoption, digital modernization, and technology-led product positioning for enterprises and startups.',
    implicationsTemplate:
      'Accelerates industry automation, data governance compliance, semiconductor supply shifts, and digital disruption.',
    defaultTags: ['Technology', 'AI', 'Digital'],
  },
};

/**
 * Verified official direct RSS/Atom feeds from major Indian, Tamil, Business,
 * Technology, and International newspaper websites (no aggregator redirects).
 */
export const DIRECT_NEWSPAPER_FEEDS: DirectNewspaperFeed[] = [
  // POLITICS (English & Tamil)
  {
    id: 'thehindu-national',
    paperName: 'The Hindu',
    domain: 'thehindu.com',
    url: 'https://www.thehindu.com/news/national/feeder/default.rss',
    category: NewsCategory.POLITICS,
    language: 'en',
  },
  {
    id: 'toi-india',
    paperName: 'Times of India',
    domain: 'timesofindia.indiatimes.com',
    url: 'https://timesofindia.indiatimes.com/rssfeeds/-2128936835.cms',
    category: NewsCategory.POLITICS,
    language: 'en',
  },
  {
    id: 'ht-india',
    paperName: 'Hindustan Times',
    domain: 'hindustantimes.com',
    url: 'https://www.hindustantimes.com/feeds/rss/india-news/rssfeed.xml',
    category: NewsCategory.POLITICS,
    language: 'en',
  },
  {
    id: 'livemint-politics',
    paperName: 'Livemint',
    domain: 'livemint.com',
    url: 'https://www.livemint.com/rss/politics',
    category: NewsCategory.POLITICS,
    language: 'en',
  },
  {
    id: 'ndtv-india',
    paperName: 'NDTV',
    domain: 'ndtv.com',
    url: 'https://feeds.feedburner.com/ndtvnews-india-news',
    category: NewsCategory.POLITICS,
    language: 'en',
  },
  {
    id: 'scroll-india',
    paperName: 'Scroll.in',
    domain: 'scroll.in',
    url: 'https://feeds.feedburner.com/ScrollinArticles.rss',
    category: NewsCategory.POLITICS,
    language: 'en',
    strictTopicMatch: true,
  },
  {
    id: 'dailythanthi-india',
    paperName: 'Daily Thanthi',
    domain: 'dailythanthi.com',
    url: 'https://www.dailythanthi.com/api/v1/collections/india-news.rss',
    category: NewsCategory.POLITICS,
    language: 'ta',
  },
  {
    id: 'maalaimalar-national',
    paperName: 'Maalaimalar',
    domain: 'maalaimalar.com',
    url: 'https://www.maalaimalar.com/api/v1/collections/national-news.rss',
    category: NewsCategory.POLITICS,
    language: 'ta',
  },
  {
    id: 'news18-ta-national',
    paperName: 'News18 Tamil',
    domain: 'tamil.news18.com',
    url: 'https://tamil.news18.com/commonfeeds/v1/tam/rss/national.xml',
    category: NewsCategory.POLITICS,
    language: 'ta',
  },
  {
    id: 'abpnadu-india',
    paperName: 'ABP Nadu',
    domain: 'tamil.abplive.com',
    url: 'https://tamil.abplive.com/news/india/feed',
    category: NewsCategory.POLITICS,
    language: 'ta',
  },
  {
    id: 'bbc-tamil-politics',
    paperName: 'BBC Tamil',
    domain: 'bbc.com',
    url: 'https://feeds.bbci.co.uk/tamil/rss.xml',
    category: NewsCategory.POLITICS,
    language: 'ta',
    strictTopicMatch: true,
  },

  // TAMIL NADU (English & Tamil)
  {
    id: 'dinakaran-tn',
    paperName: 'Dinakaran',
    domain: 'dinakaran.com',
    url: 'https://www.dinakaran.com/sitemap-news.xml',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
    strictTopicMatch: true,
  },
  {
    id: 'dailythanthi-tn',
    paperName: 'Daily Thanthi',
    domain: 'dailythanthi.com',
    url: 'https://www.dailythanthi.com/api/v1/collections/tamilnadu-news.rss',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
  },
  {
    id: 'maalaimalar-tn',
    paperName: 'Maalaimalar',
    domain: 'maalaimalar.com',
    url: 'https://www.maalaimalar.com/api/v1/collections/tamilnadu-news.rss',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
  },
  {
    id: 'thehindu-tn',
    paperName: 'The Hindu',
    domain: 'thehindu.com',
    url: 'https://www.thehindu.com/news/national/tamil-nadu/feeder/default.rss',
    category: NewsCategory.TAMIL_NADU,
    language: 'en',
  },
  {
    id: 'toi-chennai',
    paperName: 'Times of India',
    domain: 'timesofindia.indiatimes.com',
    url: 'https://timesofindia.indiatimes.com/rssfeeds/-2128816011.cms',
    category: NewsCategory.TAMIL_NADU,
    language: 'en',
  },
  {
    id: 'nie-tn',
    paperName: 'The New Indian Express',
    domain: 'newindianexpress.com',
    url: 'https://www.newindianexpress.com/states/tamil-nadu/rssfeed/?id=176&getXmlFeed=true',
    category: NewsCategory.TAMIL_NADU,
    language: 'en',
  },
  {
    id: 'news18-ta-tn',
    paperName: 'News18 Tamil',
    domain: 'tamil.news18.com',
    url: 'https://tamil.news18.com/commonfeeds/v1/tam/rss/tamil-nadu.xml',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
  },
  {
    id: 'abpnadu-tn',
    paperName: 'ABP Nadu',
    domain: 'tamil.abplive.com',
    url: 'https://tamil.abplive.com/news/tamil-nadu/feed',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
  },
  {
    id: 'oneindia-ta-tn',
    paperName: 'OneIndia Tamil',
    domain: 'tamil.oneindia.com',
    url: 'https://tamil.oneindia.com/rss/feeds/tamil-news-fb.xml',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
    strictTopicMatch: true,
  },
  {
    id: 'vikatan-news-sitemap',
    paperName: 'Vikatan',
    domain: 'vikatan.com',
    url: 'https://www.vikatan.com/news_sitemap.xml',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
    strictTopicMatch: true,
  },
  {
    id: 'vikatan-business-rss',
    paperName: 'Vikatan',
    domain: 'vikatan.com',
    url: 'https://www.vikatan.com/api/v1/collections/business.rss',
    category: NewsCategory.BUSINESS,
    language: 'ta',
    strictTopicMatch: true,
  },
  {
    id: 'hindutamil-news-sitemap',
    paperName: 'Hindu Tamil Thisai',
    domain: 'hindutamil.in',
    url: 'https://www.hindutamil.in/news_sitemap.xml',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
    strictTopicMatch: true,
  },
  {
    id: 'dinamani-news-sitemap',
    paperName: 'Dinamani',
    domain: 'dinamani.com',
    url: 'https://www.dinamani.com/news_sitemap.xml',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
    strictTopicMatch: true,
  },
  {
    id: 'puthiyathalaimurai-news-sitemap',
    paperName: 'Puthiya Thalaimurai',
    domain: 'puthiyathalaimurai.com',
    url: 'https://www.puthiyathalaimurai.com/news_sitemap.xml',
    category: NewsCategory.TAMIL_NADU,
    language: 'ta',
    strictTopicMatch: true,
  },
  {
    id: 'thenewsminute-news-sitemap',
    paperName: 'The News Minute',
    domain: 'thenewsminute.com',
    url: 'https://www.thenewsminute.com/news_sitemap.xml',
    category: NewsCategory.POLITICS,
    language: 'en',
    strictTopicMatch: true,
  },
  {
    id: 'deccanchronicle-rss',
    paperName: 'Deccan Chronicle',
    domain: 'deccanchronicle.com',
    url: 'https://www.deccanchronicle.com/rss_feed/',
    category: NewsCategory.POLITICS,
    language: 'en',
    strictTopicMatch: true,
  },

  // BUSINESS (English & Tamil)
  {
    id: 'thehindu-business',
    paperName: 'The Hindu',
    domain: 'thehindu.com',
    url: 'https://www.thehindu.com/business/feeder/default.rss',
    category: NewsCategory.BUSINESS,
    language: 'en',
  },
  {
    id: 'toi-business',
    paperName: 'Times of India',
    domain: 'timesofindia.indiatimes.com',
    url: 'https://timesofindia.indiatimes.com/rssfeeds/1898055.cms',
    category: NewsCategory.BUSINESS,
    language: 'en',
  },
  {
    id: 'bs-companies',
    paperName: 'Business Standard',
    domain: 'business-standard.com',
    url: 'https://www.business-standard.com/rss/companies-101.rss',
    category: NewsCategory.BUSINESS,
    language: 'en',
  },
  {
    id: 'ht-business',
    paperName: 'Hindustan Times',
    domain: 'hindustantimes.com',
    url: 'https://www.hindustantimes.com/feeds/rss/business/rssfeed.xml',
    category: NewsCategory.BUSINESS,
    language: 'en',
  },
  {
    id: 'nie-business',
    paperName: 'The New Indian Express',
    domain: 'newindianexpress.com',
    url: 'https://www.newindianexpress.com/business/rssfeed/?id=181&getXmlFeed=true',
    category: NewsCategory.BUSINESS,
    language: 'en',
  },
  {
    id: 'bbc-business',
    paperName: 'BBC News',
    domain: 'bbc.co.uk',
    url: 'https://feeds.bbci.co.uk/news/business/rss.xml',
    category: NewsCategory.BUSINESS,
    language: 'en',
  },
  {
    id: 'news18-ta-business',
    paperName: 'News18 Tamil',
    domain: 'tamil.news18.com',
    url: 'https://tamil.news18.com/commonfeeds/v1/tam/rss/business.xml',
    category: NewsCategory.BUSINESS,
    language: 'ta',
  },
  {
    id: 'abpnadu-business',
    paperName: 'ABP Nadu',
    domain: 'tamil.abplive.com',
    url: 'https://tamil.abplive.com/business/feed',
    category: NewsCategory.BUSINESS,
    language: 'ta',
  },

  // ECONOMY (English)
  {
    id: 'et-economy',
    paperName: 'The Economic Times',
    domain: 'economictimes.indiatimes.com',
    url: 'https://economictimes.indiatimes.com/news/economy/rssfeeds/1373380680.cms',
    category: NewsCategory.ECONOMY,
    language: 'en',
  },
  {
    id: 'thehindu-economy',
    paperName: 'The Hindu',
    domain: 'thehindu.com',
    url: 'https://www.thehindu.com/business/Economy/feeder/default.rss',
    category: NewsCategory.ECONOMY,
    language: 'en',
  },
  {
    id: 'bs-economy',
    paperName: 'Business Standard',
    domain: 'business-standard.com',
    url: 'https://www.business-standard.com/rss/economy-102.rss',
    category: NewsCategory.ECONOMY,
    language: 'en',
  },
  {
    id: 'livemint-economy',
    paperName: 'Livemint',
    domain: 'livemint.com',
    url: 'https://www.livemint.com/rss/economy',
    category: NewsCategory.ECONOMY,
    language: 'en',
  },
  {
    id: 'bs-markets',
    paperName: 'Business Standard',
    domain: 'business-standard.com',
    url: 'https://www.business-standard.com/rss/markets-106.rss',
    category: NewsCategory.ECONOMY,
    language: 'en',
  },

  // TECHNOLOGY (English)
  {
    id: 'thehindu-tech',
    paperName: 'The Hindu',
    domain: 'thehindu.com',
    url: 'https://www.thehindu.com/sci-tech/technology/feeder/default.rss',
    category: NewsCategory.TECHNOLOGY,
    language: 'en',
  },
  {
    id: 'et-tech',
    paperName: 'The Economic Times',
    domain: 'economictimes.indiatimes.com',
    url: 'https://economictimes.indiatimes.com/tech/rssfeeds/13357270.cms',
    category: NewsCategory.TECHNOLOGY,
    language: 'en',
  },
  {
    id: 'livemint-tech',
    paperName: 'Livemint',
    domain: 'livemint.com',
    url: 'https://www.livemint.com/rss/technology',
    category: NewsCategory.TECHNOLOGY,
    language: 'en',
  },
  {
    id: 'bs-tech',
    paperName: 'Business Standard',
    domain: 'business-standard.com',
    url: 'https://www.business-standard.com/rss/technology-108.rss',
    category: NewsCategory.TECHNOLOGY,
    language: 'en',
  },
  {
    id: 'ht-tech',
    paperName: 'Hindustan Times',
    domain: 'hindustantimes.com',
    url: 'https://www.hindustantimes.com/feeds/rss/technology/rssfeed.xml',
    category: NewsCategory.TECHNOLOGY,
    language: 'en',
  },
  {
    id: 'bbc-tech',
    paperName: 'BBC News',
    domain: 'bbc.co.uk',
    url: 'https://feeds.bbci.co.uk/news/technology/rss.xml',
    category: NewsCategory.TECHNOLOGY,
    language: 'en',
  },

  // INTERNATIONAL (English & Tamil)
  {
    id: 'thehindu-intl',
    paperName: 'The Hindu',
    domain: 'thehindu.com',
    url: 'https://www.thehindu.com/news/international/feeder/default.rss',
    category: NewsCategory.INTERNATIONAL,
    language: 'en',
  },
  {
    id: 'bbc-world',
    paperName: 'BBC News',
    domain: 'bbc.co.uk',
    url: 'https://feeds.bbci.co.uk/news/world/rss.xml',
    category: NewsCategory.INTERNATIONAL,
    language: 'en',
  },
  {
    id: 'aljazeera-world',
    paperName: 'Al Jazeera',
    domain: 'aljazeera.com',
    url: 'https://www.aljazeera.com/xml/rss/all.xml',
    category: NewsCategory.INTERNATIONAL,
    language: 'en',
    strictTopicMatch: true,
  },
  {
    id: 'toi-world',
    paperName: 'Times of India',
    domain: 'timesofindia.indiatimes.com',
    url: 'https://timesofindia.indiatimes.com/rssfeeds/296589292.cms',
    category: NewsCategory.INTERNATIONAL,
    language: 'en',
  },
  {
    id: 'ht-world',
    paperName: 'Hindustan Times',
    domain: 'hindustantimes.com',
    url: 'https://www.hindustantimes.com/feeds/rss/world-news/rssfeed.xml',
    category: NewsCategory.INTERNATIONAL,
    language: 'en',
  },
  {
    id: 'ndtv-world',
    paperName: 'NDTV',
    domain: 'ndtv.com',
    url: 'https://feeds.feedburner.com/ndtvnews-world-news',
    category: NewsCategory.INTERNATIONAL,
    language: 'en',
  },
  {
    id: 'nie-world',
    paperName: 'The New Indian Express',
    domain: 'newindianexpress.com',
    url: 'https://www.newindianexpress.com/world/rssfeed/?id=171&getXmlFeed=true',
    category: NewsCategory.INTERNATIONAL,
    language: 'en',
  },
  {
    id: 'dailythanthi-world',
    paperName: 'Daily Thanthi',
    domain: 'dailythanthi.com',
    url: 'https://www.dailythanthi.com/api/v1/collections/world-news.rss',
    category: NewsCategory.INTERNATIONAL,
    language: 'ta',
  },
  {
    id: 'news18-ta-world',
    paperName: 'News18 Tamil',
    domain: 'tamil.news18.com',
    url: 'https://tamil.news18.com/commonfeeds/v1/tam/rss/international.xml',
    category: NewsCategory.INTERNATIONAL,
    language: 'ta',
  },

  // INDUSTRY & CORPORATE DESKS (Classified by content into Business / Economy / Technology)
  {
    id: 'et-brandequity-media',
    paperName: 'ET BrandEquity',
    domain: 'brandequity.economictimes.indiatimes.com',
    url: 'https://brandequity.economictimes.indiatimes.com/rss/media',
    category: NewsCategory.BUSINESS,
    language: 'en',
    strictTopicMatch: true,
  },
  {
    id: 'livemint-industry',
    paperName: 'Livemint',
    domain: 'livemint.com',
    url: 'https://www.livemint.com/rss/industry',
    category: NewsCategory.BUSINESS,
    language: 'en',
  },
  {
    id: 'et-top-industry',
    paperName: 'The Economic Times',
    domain: 'economictimes.indiatimes.com',
    url: 'https://economictimes.indiatimes.com/rssfeedstopstories.cms',
    category: NewsCategory.BUSINESS,
    language: 'en',
    strictTopicMatch: true,
  },
];

export const ALL_NEWSPAPER_NAMES: string[] = Array.from(
  new Set(DIRECT_NEWSPAPER_FEEDS.map((f) => f.paperName))
).sort((a, b) => a.localeCompare(b));

export function isDirectNewspaperUrl(rawUrl: string): boolean {
  const safe = sanitizeExternalUrl(rawUrl);
  if (safe === '#') return false;
  try {
    const host = new URL(safe).hostname.toLowerCase();
    return host !== 'news.google.com' && !host.endsWith('.news.google.com');
  } catch {
    return false;
  }
}

const EXCLUDED_URL_SEGMENT_RE =
  /(^|\/)(sports?|cricket|ipl|football|soccer|tennis|badminton|hockey|kabaddi|olympics|wwe|motorsport|f1|chess|golf|athletics|cinema|movies?|entertainment|bollywood|kollywood|tollywood|hollywood|web-series|ott|tv-shows?|celebrity|lifestyle|life-style|horoscope|astrology|rasipalan|rasi-palan|devotional|spiritual|aanmeegam|recipes?|food|fashion|beauty|travel|fitness|viral|memes|photogallery|web-stories|auto-review|crime|accidents?|obituary|crossword|puzzles?|comics?)(\/|$|-)/i;

const EXCLUDED_SPORTS_EN_RE =
  /\b(cricket|ipl|bcci|icc|t20|odi|test match|world cup|virat kohli|rohit sharma|ms dhoni|dhoni|csk|rcb|kkr|srh|babar azam|deepak chahar|chahar|bumrah|ashwin|jadeja|sanju samson|hardik pandya|suryakumar|shubman gill|kl rahul|gambhir|football|fifa|premier league|champions league|la liga|messi|ronaldo|tennis|wimbledon|grand slam|badminton|hockey|kabaddi|olympics|paralympics|goalkeeper|striker|batsman|batter|bowler|wicket|innings|hat-trick|playing xi|points table|wrestling|boxing|chess|fide|gukesh|praggnanandhaa|formula 1|nba|nfl|white balls)\b/i;

const EXCLUDED_SPORTS_TA_RE =
  /(கிரிக்கெட்|ஐபிஎல்|பிசிசிஐ|டி20|ஒருநாள் போட்டி|டெஸ்ட் போட்டி|உலகக்கோப்பை|கால்பந்து|டென்னிஸ்|ஹாக்கி|கபடி|ஒலிம்பிக்|பந்துவீச்சு|பேட்டிங்|விக்கெட்|சதம்|சிஎஸ்கே|ஆர்சிபி|தோனி|கோலி|ரோகித் சர்மா|தீபக் சாஹர்|பும்ரா|சஞ்சு சாம்சன்|கிரிக்கெட் பந்து|விளையாட்டு)/;

const EXCLUDED_ENTERTAINMENT_LIFESTYLE_EN_RE =
  /\b(box office|movie review|film review|trailer|teaser|bollywood|kollywood|tollywood|hollywood|actress|actor|cinema|bigg boss|oscar|filmfare|ott release|netflix|amazon prime|arjun sarja|rajinikanth movie|ajith movie|suriya movie|dhanush movie|nayanthara|trisha|audio launch|song release|tv serial|soap opera|horoscope|zodiac|astrology|rashifal|vastu|tarot|recipe|skin care|fairness cream|fake cosmetics|weight loss|hair fall|beauty tips|pet care|dating tips|artificial flowers)\b/i;

const EXCLUDED_ENTERTAINMENT_LIFESTYLE_TA_RE =
  /(திரைப்படம்|சினிமா|நடிகர்|நடிகை|இயக்குநர்|பிக் பாஸ்|டிரெய்லர்|டீசர்|ஓடிடி|வசூல்|பாடல் வெளியீடு|இசை வெளியீடு|சீரியல்|ராசிபலன்|ஜோதிடம்|வாஸ்து|ஆன்மீகம்|சமையல்|அழகு குறிப்பு|உடல் எடை|முடி உதிர்வு|செயற்கை பூக்கள்|அர்ஜுன் சர்ஜா)/;

// Petty local crime, municipal blotter, accidents, temple festivals, job recruitment ads & course listicles
const EXCLUDED_LOCAL_BLOTTER_EN_RE =
  /\b(caught taking|bribe trap|food inspector|road accident|hit-and-run|mishap kills|drowned|suicide|murdered|stabbed|robbery|chain snatch|burglary|ganja seized|liquor smuggling|stray dog|snake bite|hostel woes|medical students protest|college fest|school annual day|temple festival|kumbabishekam|car festival|train cancelled|bus timings|uber ride|cancels multiple .* rides|recruitment 202\d|job vacancy|walk-in interview|apply online|best .* programs for|top \d+ .* courses)\b/i;

const EXCLUDED_LOCAL_BLOTTER_TA_RE =
  /(லஞ்சம் வாங்கி|கையும் களவுமாக|சாலை விபத்து|கொலை வழக்கு|தற்கொலை|திருட்டு|நகை பறிப்பு|கஞ்சா பறிமுதல்|சாராயம்|குடும்பத் தகராறு|பள்ளி விழா|கல்லூரி விழா|அரசமைப்பு தின விழா|கோவில் திருவிழா|கும்பாபிஷேகம்|தெருநாய்|பாம்பு கடி|விடுதி பிரச்சினை|டிகிரி முடித்தவர்களா|சம்பளத்தில் வேலைவாய்ப்பு|வேலைவாய்ப்பு அறிவிப்பு|நேர்முகத் தேர்வு)/;

// ===========================================================================
// ACCURATE 6-DESK CONTENT CLASSIFIER (TN Politics, India Politics,
// Geopolitics, Business, Economy, Technology) — English + Tamil
// ===========================================================================

// 1. TN POLITICS & TN POLITICIANS
const TN_POLITICIANS_EN_RE =
  /\b(m\.?k\.?\s*stalin|stalin|edappadi|palaniswami|eps|annamalai|nainar nagendran|udhayanidhi|seeman|thirumavalavan|anbumani|ramadoss|vaiko|panneerselvam|ops|ttv dhinakaran|dhinakaran|premalatha|selvaperunthagai|velmurugan|kanimozhi|duraimurugan|senthil balaji|thangam thennarasu|ma\.?\s*subramanian|sekar babu|r\.?n\.?\s*ravi|governor ravi|vijay(?:'s)?\s+(?:tvk|party|rally|road\s*show|campaign|speech|politics|cm)|tvk\s+vijay|actor-politician vijay|jayalalithaa|karunanidhi)\b/i;

const TN_POLITICIANS_TA_RE =
  /(ஸ்டாலின்|எடப்பாடி|பழனிசாமி|அண்ணாமலை|நயினார் நாகேந்திரன்|உதயநிதி|சீமான்|திருமாவளவன்|அன்புமணி|ராமதாஸ்|வைகோ|பன்னீர்செல்வம்|ஓபிஎஸ்|டிடிவி தினகரன்|தினகரன்|பிரேமலதா|செல்வப்பெருந்தகை|வேல்முருகன்|கனிமொழி|துரைமுருகன்|செந்தில் பாலாஜி|தங்கம் தென்னரசு|மா\.சுப்பிரமணியன்|சேகர்பாபு|ஆளுநர் ரவி|கலைஞர்|ஜெயலலிதா|விஜய்(?=\s*.*(தவெக|கட்சி|அரசியல்|முதல்வர்|முதல்-அமைச்சர்|தேர்தல்|ரோடு ஷோ|மாநாடு|பிரசாரம்|கூட்டணி))|(?:தவெக|முதல்வர்|முதல்-அமைச்சர்|கட்சி|அரசியல்).*விஜய்)/;

const TN_POLITICS_INSTITUTIONS_EN_RE =
  /\b(dmk|aiadmk|tvk|tamilaga vettri kazhagam|pmk|vck|ntk|naam tamilar|dmdk|mdmk|ammk|tamil nadu (?:govt|government|assembly|cabinet|minister|cm|chief minister|governor|bjp|congress|politics|election|polls|budget|scheme|police)|tn (?:govt|government|assembly|bjp|congress|minister|cm)|fort st\.?\s*george|chennai corporation|cauvery dispute|mullaperiyar|katchatheevu|neet.*tamil nadu|tamil nadu.*neet|delimitation.*tamil nadu|tamil nadu.*delimitation)\b/i;

const TN_POLITICS_INSTITUTIONS_TA_RE =
  /(திமுக|அதிமுக|அஇஅதிமுக|தவெக|தமிழக வெற்றிக் கழகம்|பாமக|விசிக|நாதக|நாம் தமிழர்|தேமுதிக|மதிமுக|அமமுக|தமிழக அரசு|தமிழ்நாடு அரசு|தமிழக பாஜக|தமிழக காங்கிரஸ்|தமிழக சட்டப்பேரவை|தமிழக சட்டசபை|சட்டப்பேரவை|சட்டசபை|தலைமைச் செயலகம்|சென்னை மாநகராட்சி|தமிழக அமைச்சர்|தமிழக முதல்வர்|காவிரி|முல்லைப்பெரியாறு|கச்சத்தீவு|தமிழக தேர்தல்|தமிழக அரசியல்|தமிழ்நாடு அரசியல்|தொகுதி மறுசீரமைப்பு|தொகுதி மறுவரையறை)/;

const TN_GEO_CONTEXT_RE =
  /\b(tamil nadu|chennai|coimbatore|madurai|trichy|tiruchirappalli|salem|tirunelveli|erode|vellore|thanjavur|thoothukudi|kancheepuram|hosur)\b|(தமிழ்நாடு|தமிழகம்|தமிழக|சென்னை|கோவை|மதுரை|திருச்சி|சேலம்|நெல்லை|ஈரோடு|வேலூர்|தஞ்சாவூர்|தூத்துக்குடி)/i;

// 2. INDIA POLITICS & INDIAN POLITICIANS
const INDIA_POLITICIANS_EN_RE =
  /\b(narendra modi|pm modi|modi|amit shah|rahul gandhi|sonia gandhi|priyanka gandhi|mallikarjun kharge|kharge|nirmala sitharaman|s\.?\s*jaishankar|jaishankar|rajnath singh|nitin gadkari|shashi tharoor|tharoor|j\.?p\.?\s*nadda|nadda|yogi adityanath|mamata banerjee|arvind kejriwal|kejriwal|nitish kumar|chandrababu naidu|pawan kalyan|jagan mohan reddy|revanth reddy|kcr|ktr|siddaramaiah|d\.?k\.?\s*shivakumar|pinarayi vijayan|devendra fadnavis|fadnavis|eknath shinde|uddhav thackeray|sharad pawar|akhilesh yadav|tejashwi yadav|prashant kishor|owaisi|omar abdullah|hemant soren|naveen patnaik|droupadi murmu|jagdeep dhankhar|om birla|ashwini vaishnaw|piyush goyal|kiren rijiju)\b/i;

const INDIA_POLITICIANS_TA_RE =
  /(நரேந்திர மோடி|பிரதமர் மோடி|மோடி|அமித் ஷா|அமித்ஷா|ராகுல் காந்தி|ராகுல்|சோனியா காந்தி|பிரியங்கா காந்தி|கார்கே|நிர்மலா சீதாராமன்|ஜெய்சங்கர்|ராஜ்நாத் சிங்|நிதின் கட்கரி|சசி தரூர்|நட்டா|யோகி ஆதித்யநாத்|மம்தா பானர்ஜி|கெஜ்ரிவால்|நிதிஷ் குமார்|சந்திரபாபு நாயுடு|பவன் கல்யாண்|ஜெகன் மோகன்|ரேவந்த் ரெட்டி|சித்தராமையா|சிவகுமார்|பினராயி விஜயன்|பட்னாவிஸ்|ஷிண்டே|உத்தவ் தாக்கரே|சரத் பவார்|அகிலேஷ் யாதவ்|தேஜஸ்வி|பிரசாந்த் கிஷோர்|ஒவைசி|திரௌபதி முர்மு)/;

const INDIA_POLITICS_INSTITUTIONS_EN_RE =
  /\b(parliament|lok sabha|rajya sabha|union cabinet|central government|centre|bjp|bharatiya janata|congress|india bloc|nda|aap|tmc|trinamool|samajwadi|rjd|jd\(u\)|jdu|tdp|ysrcp|brs|cpi\(m\)|cpim|rss|election commission|ec |evm|voter list|delimitation|waqf|ucc|uniform civil code|one nation one election|reservation|quota|parliamentary|bypoll|assembly polls|lok sabha polls|supreme court|constitution bench|governor|chief minister|deputy cm|opposition|coalition|mla|mp |bill passed|ordinance|raj bhavan|kerala govt|karnataka govt|telangana govt|andhra govt|delhi govt|maharashtra govt|bengal govt|bihar govt|up govt|gujarat govt)\b/i;

const INDIA_POLITICS_INSTITUTIONS_TA_RE =
  /(நாடாளுமன்றம்|மக்களவை|மாநிலங்களவை|மத்திய அமைச்சரவை|மத்திய அரசு|பாஜக|காங்கிரஸ்|இந்தியா கூட்டணி|என்டிஏ|ஆம் ஆத்மி|திரிணாமூல்|ஆர்\.எஸ்\.எஸ்|தேர்தல் ஆணையம்|வாக்காளர் பட்டியல்|வக்ஃப்|பொது சிவில் சட்டம்|இடஒதுக்கீடு|உச்ச நீதிமன்றம்|அரசியலமைப்பு|ஆளுநர்|முதல்வர்|எதிர்க்கட்சி|கூட்டணி|எம்\.பி|எம்\.எல்\.ஏ|மசோதா|அரசாணை|தேர்தல்|அரசியல்|கட்சி|மத்திய அமைச்சர்|கேரள அரசு|கர்நாடக அரசு|ஆந்திர அரசு|டெல்லி அரசு)/;

const OTHER_INDIAN_STATES_RE =
  /\b(kerala|keralam|karnataka|bengaluru|bangalore|telangana|hyderabad|andhra pradesh|amaravati|delhi|maharashtra|mumbai|uttar pradesh|lucknow|west bengal|kolkata|bihar|patna|gujarat|rajasthan|odisha|punjab|haryana|assam|manipur|jammu|kashmir|jharkhand|chhattisgarh|madhya pradesh|goa|himachal)\b|(கேரளா|கர்நாடகா|பெங்களூரு|தெலுங்கானா|ஐதராபாத்|ஆந்திரா|டெல்லி|மகாராஷ்டிரா|மும்பை|உத்தரபிரதேசம்|மேற்கு வங்கம்|கொல்கத்தா|பீகார்|குஜராத்|ராஜஸ்தான்|ஒடிசா|பஞ்சாப்|அசாம்|மணிப்பூர்|காஷ்மீர்)/i;

// 3. GEOPOLITICS & WORLD POLITICS
const GEOPOLITICS_LEADERS_EN_RE =
  /\b(donald trump|trump|white house|pentagon|u\.?s\.?\s+(?:senate|congress|sanctions|tariffs|president|military|navy|strikes)|vladimir putin|putin|kremlin|xi jinping|beijing|volodymyr zelenskyy|zelenskyy|benjamin netanyahu|netanyahu|keir starmer|emmanuel macron|macron|muhammad yunus|sheikh hasina|shehbaz sharif|imran khan|kim jong un|erdogan|khamenei|antonio guterres)\b/i;

const GEOPOLITICS_LEADERS_TA_RE =
  /(டிரம்ப்|வெள்ளை மாளிகை|புதின்|ஜின்பிங்|ஜெலென்ஸ்கி|நெதன்யாகு|ஸ்டார்மர்|மேக்ரான்|யூனுஸ்|ஷேக் ஹசீனா|ஷெபாஸ் ஷெரீப்|கிம் ஜாங்|எர்டோகன்|கமேனி)/;

const GEOPOLITICS_TOPICS_EN_RE =
  /\b(geopolitics|geopolitical|foreign policy|diplomacy|diplomatic|bilateral|multilateral|united nations|unsc|nato|brics|g7|g20|quad|sco|asean|european union|eu |(?:trade|import|export|u\.?s\.?|trump|china|customs)\s+tariffs?|tariffs?\s+(?:on|war|hike|threat)|trade war|sanctions|ceasefire|truce|airstrike|missile|nuclear|warhead|invasion|troops|border standoff|lac |loc |gaza|hamas|hezbollah|west bank|israel|iran|ukraine|russia|china|taiwan|south china sea|north korea|pakistan|bangladesh|sri lanka|myanmar|afghanistan|taliban|syria|lebanon|yemen|houthi|middle east|west asia|foreign minister|embassy|ambassador|treaty|(?:g7|g20|brics|nato|un|quad|sco|asean|peace|climate|cop\d+|bilateral|world)\s+summit|coup|extradition|asylum|refugees|visa curb)\b/i;

const GEOPOLITICS_TOPICS_TA_RE =
  /(புவிசார் அரசியல்|வெளியுறவு|இருதரப்பு|ஐ\.நா|நேட்டோ|பிரிக்ஸ்|ஜி20|ஜி7|வரி விதிப்பு|வர்த்தகப் போர்|பொருளாதாரத் தடை|போர் நிறுத்தம்|வான்வழித் தாக்குதல்|ஏவுகணை|அணுஆயுதம்|அணுசக்தி ஒப்பந்தம்|எல்லைப் பிரச்சினை|காசா|ஹமாஸ்|இஸ்ரேல்|ஈரான்|உக்ரைன்|ரஷ்யா|சீனா|தைவான்|வட கொரியா|பாகிஸ்தான்|வங்கதேசம்|இலங்கை|மியான்மர்|ஆப்கானிஸ்தான்|சிரியா|லெபனான்|மத்திய கிழக்கு|அமெரிக்கா|ஐரோப்பா|பிரிட்டன்|பிரான்ஸ்|ஜப்பான்|தூதரகம்|போர்|உச்சி மாநாடு|சர்வதேச)/;

// 4. ECONOMY (Macroeconomics, RBI, Policy, Inflation, GDP, Tax, Trade, Currency)
const ECONOMY_EN_RE =
  /\b(rbi|reserve bank|repo rate|reverse repo|rate hike|rate cut|mpc|monetary policy|central bank|fed |federal reserve|gdp|economic growth|macroeconomic|economy|inflation|cpi|wpi|deflation|gst|goods and services tax|income tax|direct tax|tax collection|customs duty|excise duty|union budget|fiscal deficit|current account deficit|sovereign bond|bond yield|treasury yield|rupee|forex|foreign exchange|exchange rate|dollar index|imf|world bank|adb|oecd|export|exports|import|imports|trade deficit|trade surplus|balance of payments|pmi|iip|core sector|industrial output|unemployment rate|jobs data|payroll|crude oil|opec|brent crude|gold price|bullion|msp|food inflation|credit growth|liquidity|npas|banking regulator)\b/i;

const ECONOMY_TA_RE =
  /(ரிசர்வ் வங்கி|ஆர்பிஐ|ரெப்போ|வட்டி விகிதம்|பணவியல் கொள்கை|ஜிடிபி|பொருளாதார வளர்ச்சி|பொருளாதாரம்|பணவீக்கம்|ஜிஎஸ்டி|வருமான வரி|வரி வசூல்|சுங்க வரி|பட்ஜெட்|நிதிநிலை அறிக்கை|நிதிப் பற்றாக்குறை|ரூபாய் மதிப்பு|அந்நியச் செலாவணி|டாலர்|உலக வங்கி|ஐஎம்எஃப்|ஏற்றுமதி|இறக்குமதி|வர்த்தகப் பற்றாக்குறை|கச்சா எண்ணெய்|தங்கம் விலை|பெட்ரோல் விலை|டீசல் விலை|வேலைவாய்ப்பு|பணப்புழக்கம்)/;

// 5. BUSINESS (Companies, Markets, Startups, M&A, Corporate Investments, Earnings)
const BUSINESS_EN_RE =
  /\b(sensex|nifty|bse|nse|sebi|stock market|share market|equity market|dalal street|wall street|ipo|fii|dii|mutual fund|market cap|quarterly results|q1|q2|q3|q4|net profit|revenue|ebitda|earnings|dividend|buyback|startup|funding|raises \$|raised \$|venture capital|private equity|series [a-d]|unicorn|valuation|acquisition|acquires|merger|buyout|stake sale|joint venture|mou|investment|invests|capex|expansion|factory|manufacturing plant|ceo|chairman|managing director|boardroom|layoffs|corporate|business|company|companies|enterprise|conglomerate|tata|reliance|ambani|adani|infosys|tcs|wipro|hcl|mahindra|bajaj|bharti airtel|airtel|jio|hdfc|icici|sbi|axis bank|kotak|maruti|hyundai|foxconn|ola|zomato|swiggy|flipkart|zoho|tvs|ashok leyland|l&t|indigo|air india|boeing|airbus|retail|pharma|real estate|renewable energy|solar plant|nuclear power)\b/i;

const BUSINESS_TA_RE =
  /(சென்செக்ஸ்|நிஃப்டி|பங்குச்சந்தை|பங்குச் சந்தை|செபி|ஐபிஓ|மியூச்சுவல் ஃபண்ட்|காலாண்டு முடிவு|நிகர லாபம்|வருவாய்|ஸ்டார்ட்அப்|நிதி திரட்டல்|முதலீடு|கையகப்படுத்தல்|இணைப்பு|தொழிற்சாலை|உற்பத்தி ஆலை|நிறுவனம்|தொழிலதிபர்|வணிகம்|தொழில்|டாடா|ரிலையன்ஸ்|அம்பானி|அதானி|இன்ஃபோசிஸ்|டிசிஎஸ்|விப்ரோ|மஹிந்திரா|ஏர்டெல்|ஜியோ|எச்டிஎஃப்சி|எஸ்பிஐ|மாருதி|ஹூண்டாய்|பாக்ஸ்கான்|ஸோஹோ|டிவிஎஸ்|இண்டிகோ|ஏர் இந்தியா|அணுசக்தி உற்பத்தி)/;

// 6. TECHNOLOGY (AI, Chips, Space, Cyber, Robotics, Cloud, Telecom, Digital)
const TECHNOLOGY_EN_RE =
  /\b(ai\b|artificial intelligence|genai|generative ai|llm|chatgpt|openai|anthropic|claude|gemini ai|deepseek|perplexity|agentic ai|machine learning|neural network|deepfake|vision ai|semiconductor|microchip|chipmaker|chip plant|fab|gpu|nvidia|amd|intel|tsmc|qualcomm|broadcom|apple|iphone|ios|google|android|microsoft|meta|amazon aws|aws|cloud computing|data centre|data center|saas|software|cybersecurity|cyberattack|cyber attack|ransomware|data breach|hacking|zero-day|quantum computing|robotics|humanoid|autonomous|drone tech|starlink|spacex|tesla|isro|nasa|satellite|rocket launch|gaganyaan|chandrayaan|space mission|5g|6g|telecom spectrum|upi|fintech|blockchain|crypto|bitcoin|ev battery|solid-state battery|electric vehicle tech|smartphone|wearable|gadget|tech giant|big tech|technology|digital infrastructure)\b/i;

const TECHNOLOGY_TA_RE =
  /(செயற்கை நுண்ணறிவு|ஏஐ|ஓபன்ஏஐ|சாட்ஜிபிடி|செமிகண்டக்டர்|சிப்|மைக்ரோசிப்|என்விடியா|ஆப்பிள்|ஐபோன்|கூகுள்|மைக்ரோசாப்ட்|மெட்டா|அமேசான்|டெஸ்லா|ஸ்டார்லிங்க்|ஸ்பேஸ்எக்ஸ்|இஸ்ரோ|நாசா|செயற்கைக்கோள்|ராக்கெட்|விண்கலம்|ககன்யான்|சந்திரயான்|சைபர் பாதுகாப்பு|சைபர் தாக்குதல்|ஹேக்கிங்|தரவு கசிவு|ரோபோடிக்ஸ்|ரோபோ|குவாண்டம்|5ஜி|6ஜி|யுபிஐ|கிளவுட்|டேட்டா சென்டர்|மென்பொருள்|ஸ்மார்ட்போன்|மின்சார வாகன|பேட்டரி|தொழில்நுட்பம்|டிஜிட்டல்)/;

function countRegexMatches(re: RegExp, text: string): number {
  const globalRe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  const matches = text.match(globalRe);
  return matches ? Math.min(matches.length, 4) : 0;
}

/**
 * Returns true if the article is sports, cinema/entertainment, astrology, lifestyle fluff,
 * or petty local crime/municipal blotter unrelated to politics/economy/business/tech.
 */
export function isExcludedNewsTopic(headline: string, url: string, snippet = ''): boolean {
  try {
    const pathname = new URL(url).pathname;
    if (EXCLUDED_URL_SEGMENT_RE.test(pathname)) return true;
  } catch {
    // Ignore URL parse errors here; handled separately
  }
  const combined = `${headline} ${snippet}`;
  if (EXCLUDED_SPORTS_EN_RE.test(combined) || EXCLUDED_SPORTS_TA_RE.test(combined)) {
    return true;
  }
  if (
    EXCLUDED_ENTERTAINMENT_LIFESTYLE_EN_RE.test(combined) ||
    EXCLUDED_ENTERTAINMENT_LIFESTYLE_TA_RE.test(combined)
  ) {
    return true;
  }
  // Reject petty local crime/blotter UNLESS tied to a named politician, party, or major policy
  if (EXCLUDED_LOCAL_BLOTTER_EN_RE.test(combined) || EXCLUDED_LOCAL_BLOTTER_TA_RE.test(combined)) {
    const hasHighLevelPoliticalActor =
      TN_POLITICIANS_EN_RE.test(headline) ||
      TN_POLITICIANS_TA_RE.test(headline) ||
      INDIA_POLITICIANS_EN_RE.test(headline) ||
      INDIA_POLITICIANS_TA_RE.test(headline) ||
      GEOPOLITICS_LEADERS_EN_RE.test(headline) ||
      GEOPOLITICS_LEADERS_TA_RE.test(headline);
    if (!hasHighLevelPoliticalActor) return true;
  }
  return false;
}

/**
 * Reads headline, snippet, and URL carefully in English & Tamil to classify the article
 * accurately into ONE of the 6 requested intelligence desks:
 *   1. TN Politics (TN politics, TN politicians, TN govt/parties)
 *   2. India Politics (Indian politics, Indian politicians, Parliament, other state politics)
 *   3. Geopolitics (World politics, global leaders, diplomacy, wars, tariffs, sanctions)
 *   4. Business (Companies, markets, startups, funding, earnings, corporate investments)
 *   5. Economy (RBI, GDP, inflation, GST, Budget, tax, Rupee, trade macroeconomics)
 *   6. Technology (AI, semiconductors, ISRO/space, cyber, robotics, cloud, telecom, digital)
 *
 * Returns `null` if the article does not clearly belong to any of the 6 requested domains.
 */
export function classifyNewsArticle(
  headline: string,
  snippet: string,
  originalUrl: string,
  feedHintCategory?: NewsCategory
): NewsCategory | null {
  if (isExcludedNewsTopic(headline, originalUrl, snippet)) {
    return null;
  }

  let urlPath = '';
  try {
    urlPath = new URL(originalUrl).pathname.toLowerCase();
  } catch {
    urlPath = '';
  }

  const h = headline;
  const s = snippet || '';

  const scores: Record<NewsCategory, number> = {
    [NewsCategory.TAMIL_NADU]: 0,
    [NewsCategory.POLITICS]: 0,
    [NewsCategory.INTERNATIONAL]: 0,
    [NewsCategory.BUSINESS]: 0,
    [NewsCategory.ECONOMY]: 0,
    [NewsCategory.TECHNOLOGY]: 0,
  };

  // --- 1. TN Politics ---
  const tnPoliticianHead = countRegexMatches(TN_POLITICIANS_EN_RE, h) + countRegexMatches(TN_POLITICIANS_TA_RE, h);
  const tnPoliticianSnip = countRegexMatches(TN_POLITICIANS_EN_RE, s) + countRegexMatches(TN_POLITICIANS_TA_RE, s);
  const tnInstHead = countRegexMatches(TN_POLITICS_INSTITUTIONS_EN_RE, h) + countRegexMatches(TN_POLITICS_INSTITUTIONS_TA_RE, h);
  const tnInstSnip = countRegexMatches(TN_POLITICS_INSTITUTIONS_EN_RE, s) + countRegexMatches(TN_POLITICS_INSTITUTIONS_TA_RE, s);
  const hasTnGeoHead = TN_GEO_CONTEXT_RE.test(h);
  const hasOtherStateHead = OTHER_INDIAN_STATES_RE.test(h);

  scores[NewsCategory.TAMIL_NADU] += tnPoliticianHead * 6 + tnPoliticianSnip * 2.5 + tnInstHead * 5 + tnInstSnip * 2;
  if (hasTnGeoHead && (INDIA_POLITICS_INSTITUTIONS_EN_RE.test(h) || INDIA_POLITICS_INSTITUTIONS_TA_RE.test(h))) {
    scores[NewsCategory.TAMIL_NADU] += 4;
  }
  if (/\/(tamil-?nadu|chennai)\b/.test(urlPath) && (tnPoliticianHead + tnInstHead > 0 || hasTnGeoHead)) {
    scores[NewsCategory.TAMIL_NADU] += 2;
  }
  // Never misclassify another state's non-TN story into TN Politics
  if (hasOtherStateHead && !hasTnGeoHead && tnPoliticianHead === 0 && tnInstHead === 0) {
    scores[NewsCategory.TAMIL_NADU] = 0;
  }

  // --- 2. India Politics ---
  const inPoliticianHead = countRegexMatches(INDIA_POLITICIANS_EN_RE, h) + countRegexMatches(INDIA_POLITICIANS_TA_RE, h);
  const inPoliticianSnip = countRegexMatches(INDIA_POLITICIANS_EN_RE, s) + countRegexMatches(INDIA_POLITICIANS_TA_RE, s);
  const inInstHead = countRegexMatches(INDIA_POLITICS_INSTITUTIONS_EN_RE, h) + countRegexMatches(INDIA_POLITICS_INSTITUTIONS_TA_RE, h);
  const inInstSnip = countRegexMatches(INDIA_POLITICS_INSTITUTIONS_EN_RE, s) + countRegexMatches(INDIA_POLITICS_INSTITUTIONS_TA_RE, s);

  scores[NewsCategory.POLITICS] += inPoliticianHead * 6 + inPoliticianSnip * 2.5 + inInstHead * 4.5 + inInstSnip * 1.5;
  if (hasOtherStateHead && inInstHead > 0) {
    scores[NewsCategory.POLITICS] += 3;
  }
  if (/\/(politics|government-and-politics|national|india)\b/.test(urlPath) && (inPoliticianHead + inInstHead > 0)) {
    scores[NewsCategory.POLITICS] += 1.5;
  }

  // --- 3. Geopolitics ---
  const geoLeaderHead = countRegexMatches(GEOPOLITICS_LEADERS_EN_RE, h) + countRegexMatches(GEOPOLITICS_LEADERS_TA_RE, h);
  const geoLeaderSnip = countRegexMatches(GEOPOLITICS_LEADERS_EN_RE, s) + countRegexMatches(GEOPOLITICS_LEADERS_TA_RE, s);
  const geoTopicHead = countRegexMatches(GEOPOLITICS_TOPICS_EN_RE, h) + countRegexMatches(GEOPOLITICS_TOPICS_TA_RE, h);
  const geoTopicSnip = countRegexMatches(GEOPOLITICS_TOPICS_EN_RE, s) + countRegexMatches(GEOPOLITICS_TOPICS_TA_RE, s);

  scores[NewsCategory.INTERNATIONAL] += geoLeaderHead * 6 + geoLeaderSnip * 2.5 + geoTopicHead * 4.5 + geoTopicSnip * 1.8;
  if (/\/(world|international|global|geopolitics)\b/.test(urlPath) && (geoLeaderHead + geoTopicHead > 0)) {
    scores[NewsCategory.INTERNATIONAL] += 2;
  }

  // --- 4. Economy ---
  const econHead = countRegexMatches(ECONOMY_EN_RE, h) + countRegexMatches(ECONOMY_TA_RE, h);
  const econSnip = countRegexMatches(ECONOMY_EN_RE, s) + countRegexMatches(ECONOMY_TA_RE, s);
  scores[NewsCategory.ECONOMY] += econHead * 5.5 + econSnip * 2;
  if (/\/(economy|macro|finance|budget|gst)\b/.test(urlPath) && econHead > 0) {
    scores[NewsCategory.ECONOMY] += 2.5;
  }

  // --- 5. Business ---
  const bizHead = countRegexMatches(BUSINESS_EN_RE, h) + countRegexMatches(BUSINESS_TA_RE, h);
  const bizSnip = countRegexMatches(BUSINESS_EN_RE, s) + countRegexMatches(BUSINESS_TA_RE, s);
  scores[NewsCategory.BUSINESS] += bizHead * 5 + bizSnip * 1.8;
  if (/\/(business|companies|markets?|industry|corporate)\b/.test(urlPath) && bizHead > 0) {
    scores[NewsCategory.BUSINESS] += 2;
  }

  // --- 6. Technology ---
  const techHead = countRegexMatches(TECHNOLOGY_EN_RE, h) + countRegexMatches(TECHNOLOGY_TA_RE, h);
  const techSnip = countRegexMatches(TECHNOLOGY_EN_RE, s) + countRegexMatches(TECHNOLOGY_TA_RE, s);
  scores[NewsCategory.TECHNOLOGY] += techHead * 6 + techSnip * 2.2;
  if (/\/(tech|technology|sci-tech|ai|science)\b/.test(urlPath) && techHead > 0) {
    scores[NewsCategory.TECHNOLOGY] += 2.5;
  }

  // Small gentle tie-breaker nudge (+1) from dedicated newspaper desk ONLY if content already scored >= 3.5 there
  if (feedHintCategory && scores[feedHintCategory] >= 3.5) {
    scores[feedHintCategory] += 1;
  }

  // Editorial tie-break boosts for crisp segregation:
  // 1) Explicit TN politician or TN party in headline belongs in TN Politics over generic India Politics
  if (tnPoliticianHead > 0 || tnInstHead > 0) {
    scores[NewsCategory.TAMIL_NADU] += 2;
  }
  // 2) Explicit AI/chip/ISRO/robotics/cyber in headline belongs in Technology even if funding/company is mentioned
  if (techHead > 0 && scores[NewsCategory.TECHNOLOGY] >= scores[NewsCategory.BUSINESS] - 1.5) {
    scores[NewsCategory.TECHNOLOGY] += 2;
  }
  // 3) Explicit RBI/GDP/inflation/GST/rate hike/Budget in headline belongs in Economy over Business
  if (econHead > 0 && scores[NewsCategory.ECONOMY] >= scores[NewsCategory.BUSINESS] - 1) {
    scores[NewsCategory.ECONOMY] += 1.5;
  }

  // Pick the highest-scoring desk
  let bestCategory: NewsCategory | null = null;
  let bestScore = 0;
  for (const cat of Object.values(NewsCategory)) {
    if (scores[cat] > bestScore) {
      bestScore = scores[cat];
      bestCategory = cat;
    }
  }

  // Strict accuracy gate: reject articles that did not clearly match any of the 6 requested domains
  if (!bestCategory || bestScore < 4.5) {
    return null;
  }

  return bestCategory;
}

/**
 * Returns true if the article clearly belongs to one of the 6 requested intelligence desks.
 */
export function matchesCoreIntelligenceTopics(headline: string, url: string, snippet = ''): boolean {
  return classifyNewsArticle(headline, snippet, url) !== null;
}

/**
 * Enforces Prosmack's strict editorial policy:
 * ONLY TN Politics, India Politics, Geopolitics, Business, Economy, and Technology —
 * NEVER sports, cinema, astrology, lifestyle, or petty local crime/blotter.
 */
export function isRelevantNewsArticle(
  article: { headline: string; originalUrl: string; threeLineSummary?: string[]; category?: NewsCategory },
  _requirePositiveTopicMatch = true
): boolean {
  const snippet = (article.threeLineSummary || []).join(' ');
  return classifyNewsArticle(article.headline, snippet, article.originalUrl, article.category) !== null;
}

/**
 * Re-reads every stored article's headline, summary, and URL, drops off-topic items,
 * and ensures its `category` is segregated accurately into one of the 6 requested desks.
 */
export function reclassifyAndFilterArticles(articles: NewsArticle[]): NewsArticle[] {
  const result: NewsArticle[] = [];
  for (const article of articles) {
    if (!isDirectNewspaperUrl(article.originalUrl)) continue;
    const snippet = (article.threeLineSummary || []).join(' ');
    const validHint = Object.values(NewsCategory).includes(article.category) ? article.category : undefined;
    const classified = classifyNewsArticle(article.headline, snippet, article.originalUrl, validHint);
    if (!classified) continue;
    if (classified === article.category) {
      result.push(article);
    } else {
      const tpl = CATEGORY_TEMPLATES[classified];
      result.push({
        ...article,
        category: classified,
        tags: Array.from(new Set([...tpl.defaultTags, article.source])).slice(0, 4),
      });
    }
  }
  return result;
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#160;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlTags(input: string): string {
  return decodeXmlEntities(input)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(block: string, tag: string): string {
  const escaped = tag.replace(':', '\\:');
  const regex = new RegExp(`<${escaped}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${escaped}>`, 'i');
  const match = block.match(regex);
  return match ? match[1].trim() : '';
}

function extractLink(block: string): string {
  const tagVal = decodeXmlEntities(extractTag(block, 'link')).trim();
  if (tagVal && /^https?:\/\//i.test(tagVal)) {
    return tagVal;
  }
  // News Sitemap <loc>https://...</loc>
  const locVal = decodeXmlEntities(extractTag(block, 'loc')).trim();
  if (locVal && /^https?:\/\//i.test(locVal)) {
    return locVal;
  }
  // Atom-style <link rel="alternate" href="https://..." />
  const hrefMatch = block.match(/<link[^>]*\bhref=["']([^"']+)["'][^>]*>/i);
  if (hrefMatch?.[1]) {
    return decodeXmlEntities(hrefMatch[1]).trim();
  }
  const guidVal = decodeXmlEntities(extractTag(block, 'guid')).trim();
  if (guidVal && /^https?:\/\//i.test(guidVal)) {
    return guidVal;
  }
  return '';
}

function extractDateString(block: string): string {
  const candidates = [
    extractTag(block, 'pubDate'),
    extractTag(block, 'news:publication_date'),
    extractTag(block, 'dc:date'),
    extractTag(block, 'published'),
    extractTag(block, 'atom:updated'),
    extractTag(block, 'updated'),
    extractTag(block, 'lastmod'),
  ];
  for (const raw of candidates) {
    const cleaned = stripHtmlTags(raw);
    if (cleaned) return cleaned;
  }
  return '';
}

export interface ParsedNewspaperItem {
  headline: string;
  originalUrl: string;
  publishedAt: string;
  snippet: string;
}

/**
 * Parses an RSS 2.0, Atom XML, or News Sitemap (<url>) feed directly from a newspaper website.
 * Strictly keeps only Today & Yesterday items with direct newspaper URLs,
 * sorted newest-first -> oldest-last.
 */
export function parseNewspaperFeedXml(
  xml: string,
  limit: number,
  now: Date = new Date(),
  includeTimezoneCushion = false
): ParsedNewspaperItem[] {
  const itemMatches = xml.match(/<(?:item|entry|url)\b[\s\S]*?<\/(?:item|entry|url)>/gi) || [];
  const candidates: ParsedNewspaperItem[] = [];
  const seenUrls = new Set<string>();

  for (const itemXml of itemMatches) {
    const headline =
      stripHtmlTags(extractTag(itemXml, 'news:title')) ||
      stripHtmlTags(extractTag(itemXml, 'title'));
    const rawLink = extractLink(itemXml);
    const rawDate = extractDateString(itemXml);
    const rawDesc =
      stripHtmlTags(extractTag(itemXml, 'description')) ||
      stripHtmlTags(extractTag(itemXml, 'summary')) ||
      stripHtmlTags(extractTag(itemXml, 'content:encoded'));

    if (!headline || headline.length < 8 || !rawLink || !rawDate) continue;

    const ts = Date.parse(rawDate);
    if (Number.isNaN(ts)) continue;

    const publishedAt = new Date(ts).toISOString();
    const inWindow = includeTimezoneCushion
      ? isWithinTwoDayStorageWindow(publishedAt, now)
      : isTodayOrYesterday(publishedAt, now);
    if (!inWindow) continue;

    const safeUrl = sanitizeExternalUrl(rawLink);
    if (safeUrl === '#' || !isDirectNewspaperUrl(safeUrl)) continue;
    if (seenUrls.has(safeUrl)) continue;
    seenUrls.add(safeUrl);

    candidates.push({
      headline: headline.slice(0, 240),
      originalUrl: safeUrl,
      publishedAt,
      snippet: rawDesc.slice(0, 360),
    });
  }

  candidates.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  return candidates.slice(0, limit);
}

function buildArticleFromNewspaperItem(
  item: ParsedNewspaperItem,
  feed: DirectNewspaperFeed,
  resolvedCategory: NewsCategory
): NewsArticle {
  const tpl = CATEGORY_TEMPLATES[resolvedCategory];
  const isUrgent =
    /\b(breaking|urgent|alert|just in|live|crash|surge|ban|election|budget|rbi|war|strike|verdict)\b/i.test(
      item.headline
    ) || /(முக்கிய|அதிரடி|அறிவிப்பு|உத்தரவு|தீர்ப்பு)/.test(item.headline);

  const normalizedHead = item.headline.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, '');
  const normalizedSnip = item.snippet.toLowerCase().replace(/[^a-z0-9\u0B80-\u0BFF]+/g, '');
  const snippetUseful =
    item.snippet.length >= 35 &&
    !normalizedSnip.startsWith(normalizedHead.slice(0, Math.min(28, normalizedHead.length)));

  const secondLineEn = snippetUseful
    ? item.snippet.slice(0, 220)
    : `Published directly on ${feed.paperName} (${feed.domain}) under the ${resolvedCategory} desk.`;

  const secondLineTa = snippetUseful
    ? item.snippet.slice(0, 220)
    : `${feed.paperName} (${feed.domain}) இணையதளத்திலிருந்து நேரடியாக சேகரிக்கப்பட்ட ${resolvedCategory} செய்தி.`;

  const threeLineSummary =
    feed.language === 'ta'
      ? [
          `${item.headline} — ${feed.paperName} நேரடி செய்தி.`,
          secondLineTa,
          `தொடர்புடைய துறைகள் மற்றும் முடிவெடுப்பவர்கள் இந்த தகவலை கண்காணித்து வருகின்றனர்.`,
        ]
      : [
          `${item.headline} (reported directly by ${feed.paperName}).`,
          secondLineEn,
          `Tracked under Prosmack ${resolvedCategory} desk for strategic business and policy monitoring.`,
        ];

  const whyItMatters =
    feed.language === 'ta'
      ? `${feed.paperName} வெளியிட்டுள்ள இந்த நேரடி செய்தி ${resolvedCategory} துறையின் தற்போதைய போக்குகளையும் கொள்கை முடிவுகளையும் பிரதிபலிக்கிறது.`
      : tpl.whyTemplate(feed.paperName);

  const businessOpportunity =
    feed.language === 'ta'
      ? `${resolvedCategory} துறையில் உருவாகும் புதிய தேவைகளுக்கு ஏற்ப பிராண்ட் வியூகம், வாடிக்கையாளர் தொடர்பு மற்றும் சந்தை விரிவாக்க வாய்ப்புகளை பயன்படுத்தலாம்.`
      : tpl.opportunityTemplate;

  const politicalOrIndustryImplications =
    feed.language === 'ta'
      ? `தமிழ்நாடு மற்றும் இந்திய அளவில் துறைசார் திட்டமிடல், முதலீடுகள் மற்றும் கொள்கை மாற்றங்களில் தாக்கத்தை ஏற்படுத்தக்கூடும்.`
      : tpl.implicationsTemplate;

  const hashId = crypto
    .createHash('sha1')
    .update(`${feed.id}:${item.originalUrl}`)
    .digest('hex')
    .slice(0, 12);

  return {
    id: `paper-${hashId}`,
    category: resolvedCategory,
    language: feed.language,
    headline: item.headline,
    source: feed.paperName,
    publishedAt: item.publishedAt,
    threeLineSummary,
    whyItMatters,
    businessOpportunity,
    politicalOrIndustryImplications,
    originalUrl: item.originalUrl,
    isBreaking: isUrgent,
    tags: Array.from(new Set([...tpl.defaultTags, feed.paperName])).slice(0, 4),
    aiGenerated: false,
  };
}

/**
 * Retains up to `maxPerDay` Today articles AND up to `maxPerDay` Yesterday/timezone-cushion
 * articles, sorted newest-first, so high Today volume can never evict Yesterday news.
 */
export function capTwoDayArticles<T extends { publishedAt: string }>(
  articles: T[],
  maxPerDay = 1000,
  now: Date = new Date()
): T[] {
  const sorted = articles
    .filter((a) => isWithinTwoDayStorageWindow(a.publishedAt, now))
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  const todayBucket: T[] = [];
  const previousBucket: T[] = [];
  for (const article of sorted) {
    if (getNewsDayLabel(article.publishedAt, now) === 'Today') {
      if (todayBucket.length < maxPerDay) todayBucket.push(article);
    } else {
      if (previousBucket.length < maxPerDay) previousBucket.push(article);
    }
  }
  return [...todayBucket, ...previousBucket].sort(
    (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)
  );
}

async function fetchSingleNewspaperFeed(
  feed: DirectNewspaperFeed,
  limitPerDay: number
): Promise<NewsArticle[]> {
  const response = await fetch(feed.url, {
    headers: {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
    },
    signal: AbortSignal.timeout(8500),
  });

  if (!response.ok) {
    throw new Error(`${feed.paperName} feed returned ${response.status}`);
  }

  const xml = await response.text();
  const now = new Date();
  // Parse all valid items within the timezone-safe 2-day window so Yesterday is never truncated by Today
  const parsed = parseNewspaperFeedXml(xml, 500, now, true);
  const classifiedItems: Array<{ item: ParsedNewspaperItem; category: NewsCategory }> = [];
  for (const item of parsed) {
    const resolved = classifyNewsArticle(item.headline, item.snippet, item.originalUrl, feed.category);
    if (!resolved) continue;
    classifiedItems.push({ item, category: resolved });
  }

  const balanced = capTwoDayArticles(
    classifiedItems.map((entry) => ({ ...entry, publishedAt: entry.item.publishedAt })),
    limitPerDay,
    now
  );
  return balanced.map((entry) => buildArticleFromNewspaperItem(entry.item, feed, entry.category));
}

function dedupeAndSortDirectArticles(articles: NewsArticle[]): NewsArticle[] {
  const now = new Date();
  const recentSorted = reclassifyAndFilterArticles(
    articles.filter((a) => isWithinTwoDayStorageWindow(a.publishedAt, now))
  ).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));

  const seenUrls = new Set<string>();
  const urlUnique: NewsArticle[] = [];
  for (const a of recentSorted) {
    const key = a.originalUrl.toLowerCase();
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    urlUnique.push(a);
  }
  return capTwoDayArticles(filterDuplicateHeadlines(urlUnique).unique, 1000, now);
}

/**
 * Fetches fresh Today & Yesterday news directly from official newspaper websites
 * matching the requested category, language, and optional newspaper source.
 */
export async function fetchDirectNewspaperFeeds(params: {
  category?: 'All' | NewsCategory;
  language?: 'all' | NewsLanguage;
  source?: string;
  limitPerFeed?: number;
}): Promise<{ articles: NewsArticle[]; activePapers: string[] }> {
  const category = params.category || 'All';
  const language = params.language || 'all';
  const source = params.source && params.source !== 'All' ? params.source : '';

  let targetFeeds = DIRECT_NEWSPAPER_FEEDS.filter((f) => {
    if (category !== 'All' && f.category !== category) return false;
    if (language !== 'all' && f.language !== language) return false;
    if (source && f.paperName !== source) return false;
    return true;
  });

  // If a language+category combo has no dedicated feed (e.g., Economy Tamil), fall back to all matching feeds in that category
  if (targetFeeds.length === 0 && category !== 'All') {
    targetFeeds = DIRECT_NEWSPAPER_FEEDS.filter((f) => f.category === category);
  }

  // Day-balanced per-feed limit: keep up to 40 Today + 40 Yesterday per feed across all papers
  const limitPerDay = params.limitPerFeed ?? (targetFeeds.length > 12 ? 40 : 80);

  const settled = await Promise.allSettled(
    targetFeeds.map((feed) => fetchSingleNewspaperFeed(feed, limitPerDay))
  );

  const collected: NewsArticle[] = [];
  const activePapers = new Set<string>();

  settled.forEach((result, idx) => {
    if (result.status === 'fulfilled' && result.value.length > 0) {
      collected.push(...result.value);
      activePapers.add(targetFeeds[idx].paperName);
    }
  });

  return {
    articles: dedupeAndSortDirectArticles(collected),
    activePapers: Array.from(activePapers).sort((a, b) => a.localeCompare(b)),
  };
}

let rotationCursor = 0;

/**
 * Automated collector called on boot and every 60 seconds.
 * - Sweeps ALL 25 newspaper websites in parallel whenever Today or Yesterday coverage is light
 *   (or on initial boot), pulling BOTH Today and Yesterday articles from every desk.
 * - Immediately prioritizes any newly added newspaper that currently has 0 articles stored.
 * - On subsequent minute ticks, polls rotating batches of 15 direct newspaper feeds.
 */
export async function collectMinuteNewspaperBatch(params: {
  existingArticles: NewsArticle[];
}): Promise<NewsArticle[]> {
  const now = new Date();
  const existingDirect = dedupeAndSortDirectArticles(params.existingArticles);
  const existingIds = new Set(existingDirect.map((a) => a.id));
  const existingUrls = new Set(existingDirect.map((a) => a.originalUrl.toLowerCase()));
  const existingPapers = new Set(existingDirect.map((a) => a.source));

  const todayCount = existingDirect.filter((a) => getNewsDayLabel(a.publishedAt, now) === 'Today').length;
  const yesterdayCount = existingDirect.filter((a) => getNewsDayLabel(a.publishedAt, now) !== 'Today').length;
  const missingPaperFeeds = DIRECT_NEWSPAPER_FEEDS.filter((f) => !existingPapers.has(f.paperName));

  let batchFeeds: DirectNewspaperFeed[];
  let limitPerDay: number;

  if (todayCount < 200 || yesterdayCount < 150) {
    // Full sweep across all 25 newspaper websites so both Today and Yesterday are completely populated
    batchFeeds = DIRECT_NEWSPAPER_FEEDS;
    limitPerDay = 40;
  } else if (missingPaperFeeds.length > 0) {
    batchFeeds = missingPaperFeeds;
    limitPerDay = 40;
  } else {
    const batchSize = 15;
    batchFeeds = [];
    for (let i = 0; i < batchSize; i++) {
      batchFeeds.push(DIRECT_NEWSPAPER_FEEDS[(rotationCursor + i) % DIRECT_NEWSPAPER_FEEDS.length]);
    }
    rotationCursor = (rotationCursor + batchSize) % DIRECT_NEWSPAPER_FEEDS.length;
    limitPerDay = 40;
  }

  const settled = await Promise.allSettled(
    batchFeeds.map((feed) => fetchSingleNewspaperFeed(feed, limitPerDay))
  );

  const collected: NewsArticle[] = [];
  for (const res of settled) {
    if (res.status === 'fulfilled' && res.value.length > 0) {
      collected.push(...res.value);
    }
  }

  if (collected.length === 0) return [];

  const combined = dedupeAndSortDirectArticles([...collected, ...existingDirect]);
  return combined.filter(
    (a) => !existingIds.has(a.id) && !existingUrls.has(a.originalUrl.toLowerCase())
  );
}
