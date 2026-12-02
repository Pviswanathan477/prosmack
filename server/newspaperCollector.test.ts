import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_NEWSPAPER_NAMES,
  capTwoDayArticles,
  classifyNewsArticle,
  DIRECT_NEWSPAPER_FEEDS,
  isDirectNewspaperUrl,
  isExcludedNewsTopic,
  isRelevantNewsArticle,
  parseNewspaperFeedXml,
} from './newspaperCollector';
import { NewsCategory } from '../src/types';

test('isDirectNewspaperUrl accepts direct newspaper domains and rejects Google News redirects', () => {
  assert.equal(isDirectNewspaperUrl('https://www.thehindu.com/news/national/article123.ece'), true);
  assert.equal(isDirectNewspaperUrl('https://tamil.news18.com/tamil-nadu/story-1.html'), true);
  assert.equal(isDirectNewspaperUrl('https://news.google.com/rss/articles/CBMiWWh0dHBz'), false);
  assert.equal(isDirectNewspaperUrl('javascript:alert(1)'), false);
});

test('parseNewspaperFeedXml parses RSS CDATA dates, filters Today/Yesterday only, and sorts newest-first', () => {
  const now = new Date('2026-11-30T11:30:00Z');
  const sampleXml = `<?xml version="1.0" encoding="UTF-8"?>
  <rss version="2.0">
    <channel>
      <item>
        <title><![CDATA[Old October headline should be excluded]]></title>
        <link>https://www.thehindu.com/news/old-october.ece</link>
        <pubDate><![CDATA[Wed, 21 Oct 2026 07:00:00 GMT]]></pubDate>
        <description><![CDATA[Old news description text here.]]></description>
      </item>
      <item>
        <title><![CDATA[Yesterday evening Chennai industrial corridor update]]></title>
        <link>https://www.thehindu.com/news/national/tamil-nadu/yesterday.ece</link>
        <pubDate><![CDATA[Sun, 29 Nov 2026 16:30:00 +0530]]></pubDate>
        <description><![CDATA[Tamil Nadu announces new industrial corridor milestones in Chennai.]]></description>
      </item>
      <item>
        <title><![CDATA[Today latest RBI liquidity review announcement]]></title>
        <link>https://economictimes.indiatimes.com/news/economy/rbi-latest.cms</link>
        <pubDate>Mon, 30 Nov 2026 16:40:00 +0530</pubDate>
        <description>RBI outlines liquidity framework for Q3 FY27 across commercial banks.</description>
      </item>
      <item>
        <title>Aggregator redirect should be blocked</title>
        <link>https://news.google.com/rss/articles/abc123</link>
        <pubDate>Mon, 30 Nov 2026 16:50:00 +0530</pubDate>
      </item>
    </channel>
  </rss>`;

  const parsed = parseNewspaperFeedXml(sampleXml, 10, now);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].headline, 'Today latest RBI liquidity review announcement');
  assert.equal(parsed[0].originalUrl, 'https://economictimes.indiatimes.com/news/economy/rbi-latest.cms');
  assert.equal(parsed[1].headline, 'Yesterday evening Chennai industrial corridor update');
  assert.ok(Date.parse(parsed[0].publishedAt) > Date.parse(parsed[1].publishedAt));
});

test('parseNewspaperFeedXml parses News Sitemap <url> blocks (Dinakaran) with Today/Yesterday filtering', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
  <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:news="http://www.google.com/schemas/sitemap-news/0.9">
    <url>
      <loc>https://www.dinakaran.com/news/financial_allocation_chennai_corporation/</loc>
      <news:news>
        <news:publication><news:name>Dinakaran</news:name><news:language>ta</news:language></news:publication>
        <news:publication_date>2026-11-30T17:13:01+05:30</news:publication_date>
        <news:title>சென்னை மாநகராட்சிக்கு ரூ.500 கோடி நிதி ஒதுக்கீடு</news:title>
      </news:news>
    </url>
    <url>
      <loc>https://www.dinakaran.com/news/old_story_excluded/</loc>
      <news:news>
        <news:publication_date>2026-11-10T10:00:00+05:30</news:publication_date>
        <news:title>பழைய செய்தி விலக்கப்பட வேண்டும்</news:title>
      </news:news>
    </url>
  </urlset>`;

  const parsed = parseNewspaperFeedXml(sitemapXml, 10, now);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].headline, 'சென்னை மாநகராட்சிக்கு ரூ.500 கோடி நிதி ஒதுக்கீடு');
  assert.equal(parsed[0].originalUrl, 'https://www.dinakaran.com/news/financial_allocation_chennai_corporation/');
});

test('isExcludedNewsTopic and isRelevantNewsArticle block sports/cinema/lifestyle and keep politics/economy/tech', () => {
  // Block sports (English & Tamil)
  assert.equal(
    isExcludedNewsTopic(
      'ஐபிஎல் கிரிக்கெட் பந்துகளின் எடையை சரிபார்க்கவும்: பிசிசிஐக்கு தீபக் சாஹர் கோரிக்கை',
      'https://www.maalaimalar.com/sports/cricket/chahar-asks-bcci-to-check-weight'
    ),
    true
  );
  assert.equal(
    isExcludedNewsTopic(
      'Virat Kohli hits century in IPL clash against CSK',
      'https://www.thehindu.com/sport/cricket/kohli-ipl.ece'
    ),
    true
  );
  // Block cinema & lifestyle fluff
  assert.equal(
    isExcludedNewsTopic(
      'Arjun Sarja movie trailer release announced for OTT',
      'https://www.vikatan.com/cinema/arjun-sarja-trailer'
    ),
    true
  );
  assert.equal(
    isExcludedNewsTopic(
      'விமானத்தில் பறக்கும் செயற்கை பூக்கள் தொழில்முனைவோர் செல்வசங்கரி!!!',
      'https://www.dinakaran.com/news/on-the-plane-flying-artificial-flowers/'
    ),
    true
  );
  // Keep TN politics, India/World politics, Economy, Technology
  assert.equal(
    isRelevantNewsArticle(
      {
        headline: 'சென்னை மாநகராட்சிக்கு ரூ.500 கோடி நிதி ஒதுக்கீடு',
        originalUrl: 'https://www.dinakaran.com/news/financial_allocation_chennai_corporation/',
      },
      true
    ),
    true
  );
  assert.equal(
    isRelevantNewsArticle(
      {
        headline: 'திருச்சியில் நாளை 16 கி.மீ. ரோடு ஷோ நடத்தும் முதல்-அமைச்சர் விஜய்: பலத்த போலீஸ் பாதுகாப்பு',
        originalUrl: 'https://www.dailythanthi.com/news/tamilnadu/chief-minister-vijay-trichy-road-show',
      },
      true
    ),
    true
  );
  assert.equal(
    isRelevantNewsArticle(
      {
        headline: 'India GDP grows 7.9% in July–September, beating forecasts',
        originalUrl: 'https://www.thehindu.com/business/Economy/india-gdp-q2.ece',
      },
      true
    ),
    true
  );
  assert.equal(
    isRelevantNewsArticle(
      {
        headline: 'Semiconductor AI chip plant approved in Tamil Nadu by Union Cabinet',
        originalUrl: 'https://economictimes.indiatimes.com/tech/ai-chip-plant.cms',
      },
      true
    ),
    true
  );
});

test('DIRECT_NEWSPAPER_FEEDS covers all 6 NewsCategory desks including Vikatan, Dinakaran, Daily Thanthi, Maalaimalar, Hindu Tamil Thisai, Dinamani, and Puthiya Thalaimurai', () => {
  for (const cat of Object.values(NewsCategory)) {
    const matching = DIRECT_NEWSPAPER_FEEDS.filter((f) => f.category === cat);
    assert.ok(matching.length >= 3, `Expected at least 3 direct newspaper feeds for ${cat}`);
  }
  assert.ok(DIRECT_NEWSPAPER_FEEDS.some((f) => f.language === 'ta'));
  for (const requiredPaper of [
    'Vikatan',
    'Dinakaran',
    'Daily Thanthi',
    'Maalaimalar',
    'Hindu Tamil Thisai',
    'Dinamani',
    'Puthiya Thalaimurai',
    'The News Minute',
    'Deccan Chronicle',
  ]) {
    assert.ok(ALL_NEWSPAPER_NAMES.includes(requiredPaper), `Missing required newspaper: ${requiredPaper}`);
  }
});

test('classifyNewsArticle accurately segregates TN Politics, India Politics, Geopolitics, Business, Economy, and Technology while rejecting local blotter', () => {
  // 1. TN Politics (EN & TA)
  assert.equal(
    classifyNewsArticle(
      'CM Stalin slams Centre over delimitation, calls all-party DMK-AIADMK meet in Chennai',
      '',
      'https://www.thehindu.com/news/national/tamil-nadu/stalin-delimitation.ece'
    ),
    NewsCategory.TAMIL_NADU
  );
  assert.equal(
    classifyNewsArticle(
      'திருச்சியில் ரோடு ஷோ நடத்தும் தவெக தலைவர் விஜய்: திமுகவை சாடும் பிரசாரம்',
      '',
      'https://www.dailythanthi.com/news/tamilnadu/vijay-tvk-trichy'
    ),
    NewsCategory.TAMIL_NADU
  );

  // 2. India Politics (never misclassified as TN Politics even if from Chennai feed)
  assert.equal(
    classifyNewsArticle(
      'Keralam Governor Appoints Interim VCs to Two Universities amid Cabinet tussle',
      '',
      'https://www.deccanchronicle.com/nation/kerala-governor-vc',
      NewsCategory.TAMIL_NADU
    ),
    NewsCategory.POLITICS
  );
  assert.equal(
    classifyNewsArticle(
      'Special Parliamentary session: Shashi Tharoor and Rahul Gandhi debate Delimitation in Lok Sabha',
      '',
      'https://www.thehindu.com/news/national/parliament-delimitation.ece'
    ),
    NewsCategory.POLITICS
  );

  // 3. Geopolitics
  assert.equal(
    classifyNewsArticle(
      'Trump warns of new tariffs on China as Russia-Ukraine ceasefire talks stall at UN',
      '',
      'https://www.bbc.com/news/world-trump-tariffs'
    ),
    NewsCategory.INTERNATIONAL
  );

  // 4. Economy
  assert.equal(
    classifyNewsArticle(
      'RBI repo rate hike certain as GDP grows 7.9% and inflation edges up',
      '',
      'https://economictimes.indiatimes.com/news/economy/rbi-rate-hike.cms'
    ),
    NewsCategory.ECONOMY
  );

  // 5. Business
  assert.equal(
    classifyNewsArticle(
      'Adani Group announces Rs 2.5 lakh crore investment in four states; Sensex jumps 1,682 points',
      '',
      'https://www.business-standard.com/companies/adani-investment'
    ),
    NewsCategory.BUSINESS
  );

  // 6. Technology
  assert.equal(
    classifyNewsArticle(
      'Ripik.ai raises $14 mn to take its factory vision AI into robotics and semiconductor fabs',
      '',
      'https://www.business-standard.com/companies/ripik-ai-funding',
      NewsCategory.BUSINESS
    ),
    NewsCategory.TECHNOLOGY
  );

  // Reject local crime blotter & routine town ceremonies
  assert.equal(
    classifyNewsArticle(
      'Warangal Food Inspector, Aide Caught Taking Rs.20,000 Bribe',
      '',
      'https://www.deccanchronicle.com/southern-states/telangana/warangal-bribe'
    ),
    null
  );
  assert.equal(
    classifyNewsArticle(
      'Medical students protest over infrastructure woes in govt colleges across Telangana',
      '',
      'https://timesofindia.indiatimes.com/city/hyderabad/medical-students-protest.cms'
    ),
    null
  );
  assert.equal(
    classifyNewsArticle(
      'வாலாஜாபாத்தில் இந்திய அரசமைப்பு தின விழா',
      '',
      'https://www.dinamani.com/all-editions/edition-chennai/walajabad-function'
    ),
    null
  );
});

test('capTwoDayArticles keeps balanced Today and Yesterday buckets so Today volume never evicts Yesterday news', () => {
  const now = new Date('2026-11-30T12:00:00Z');
  const todayItems = Array.from({ length: 12 }, (_, idx) => ({
    id: `t-${idx}`,
    publishedAt: new Date(now.getTime() - idx * 60_000).toISOString(),
  }));
  const yesterdayItems = Array.from({ length: 10 }, (_, idx) => ({
    id: `y-${idx}`,
    publishedAt: new Date('2026-11-29T18:00:00Z').getTime() - idx * 60_000,
  })).map((x) => ({ id: x.id, publishedAt: new Date(x.publishedAt).toISOString() }));

  const capped = capTwoDayArticles([...todayItems, ...yesterdayItems], 5, now);
  const keptToday = capped.filter((i) => i.id.startsWith('t-'));
  const keptYesterday = capped.filter((i) => i.id.startsWith('y-'));
  assert.equal(keptToday.length, 5);
  assert.equal(keptYesterday.length, 5);
  assert.ok(Date.parse(capped[0].publishedAt) > Date.parse(capped[capped.length - 1].publishedAt));
});
