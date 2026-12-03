import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import crypto from 'crypto';
import { DailyBriefing, NewsArticle, NewsCategory, NewsLanguage } from '../src/types.js';
import { sanitizeExternalUrl } from '../src/utils/crmLogic.js';

const FAST_AI_MODEL = 'gemini-3.1-flash-lite';
const FALLBACK_AI_MODEL = 'gemini-4-hydrogen';
const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';

function getGeminiApiKey(): string | null {
  const raw = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!raw || raw === 'MY_GEMINI_API_KEY') return null;
  return raw;
}

function getOpenAiApiKey(): string | null {
  const raw = (process.env.OPENAI_API_KEY || '').trim();
  if (!raw || raw === 'MY_OPENAI_API_KEY') return null;
  return raw;
}

function getOpenAiModel(): string {
  return process.env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL;
}

function getClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function requireAnyAiProvider(): { gemini: GoogleGenAI | null; openAiKey: string | null } {
  const gemini = getClient();
  const openAiKey = getOpenAiApiKey();
  if (!gemini && !openAiKey) {
    throw new Error(
      'AI API key is not configured. Please add GEMINI_API_KEY or OPENAI_API_KEY in Settings > Secrets.'
    );
  }
  return { gemini, openAiKey };
}

export function formatGeminiError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  try {
    const parsed = JSON.parse(raw) as { error?: { code?: number; message?: string; status?: string } };
    if (parsed?.error?.message) {
      if (parsed.error.code === 503 || parsed.error.status === 'UNAVAILABLE') {
        return 'Prosmack AI is experiencing temporary high demand. Please retry in a few seconds.';
      }
      if (parsed.error.code === 429 || parsed.error.status === 'RESOURCE_EXHAUSTED') {
        return 'Prosmack AI rate limit reached. Please wait a moment or check your API quota in Settings > Secrets.';
      }
      if (parsed.error.code === 400 || parsed.error.code === 401 || parsed.error.code === 403) {
        return 'AI API key error. Please verify your API key in Settings > Secrets.';
      }
      return parsed.error.message;
    }
  } catch {
    // Not raw JSON
  }
  if (/503|UNAVAILABLE|high demand/i.test(raw)) {
    return 'Prosmack AI is experiencing temporary high demand. Please retry in a few seconds.';
  }
  if (/429|RESOURCE_EXHAUSTED|insufficient_quota/i.test(raw)) {
    return 'Prosmack AI rate limit or quota reached. Please check your API billing/quota in Settings > Secrets.';
  }
  if (/invalid_api_key|incorrect api key|401/i.test(raw)) {
    return 'AI API key error. Please verify your API key in Settings > Secrets.';
  }
  return raw || 'Prosmack AI request failed.';
}

async function withGeminiRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err || '');
      const isTransient = /503|500|UNAVAILABLE|high demand|overloaded|fetch failed/i.test(msg);
      if (!isTransient || attempt === maxRetries) {
        throw new Error(formatGeminiError(err));
      }
      await new Promise((resolve) => setTimeout(resolve, 450 * (attempt + 1)));
    }
  }
  throw new Error(formatGeminiError(lastErr));
}

async function callFastWithFallback<T>(
  fastCall: () => Promise<T>,
  fallbackCall: () => Promise<T>
): Promise<T> {
  try {
    return await fastCall();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/404|NOT_FOUND|503|500|UNAVAILABLE|high demand|overloaded|invalid|unsupported/i.test(msg)) {
      return await withGeminiRetry(fallbackCall, 1);
    }
    throw new Error(formatGeminiError(err));
  }
}

interface OpenAiMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

function toOpenAiError(status: number, bodyText: string): Error {
  let apiMsg = '';
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: string; code?: string } };
    apiMsg = parsed?.error?.message || '';
    if (status === 401 || parsed?.error?.code === 'invalid_api_key') {
      return new Error('OpenAI API key is invalid or revoked. Please check OPENAI_API_KEY in Settings > Secrets.');
    }
    if (status === 429 || parsed?.error?.code === 'insufficient_quota') {
      return new Error('OpenAI rate limit or quota reached. Please check your OpenAI billing/quota in Settings > Secrets.');
    }
  } catch {
    // Non-JSON body
  }
  if (status >= 500) {
    return new Error('Prosmack AI is experiencing temporary high demand. Please retry in a few seconds.');
  }
  return new Error(apiMsg || `OpenAI request failed (${status}).`);
}

async function callOpenAiJson(params: {
  openAiKey: string;
  prompt: string;
  systemInstruction?: string;
}): Promise<{ text: string; model: string }> {
  const model = getOpenAiModel();
  const messages: OpenAiMessage[] = [];
  if (params.systemInstruction) {
    messages.push({ role: 'system', content: params.systemInstruction });
  }
  messages.push({
    role: 'user',
    content: `${params.prompt}\n\nRespond ONLY with valid JSON.`,
  });

  const res = await fetch(OPENAI_CHAT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.openAiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages,
      response_format: { type: 'json_object' },
      temperature: 0.3,
    }),
    signal: AbortSignal.timeout(45_000),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw toOpenAiError(res.status, rawText);
  }
  const data = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const content = (data.choices?.[0]?.message?.content || '{}').trim();
  return { text: content, model };
}

async function callOpenAiText(params: {
  openAiKey: string;
  messages: AiChatTurn[];
  systemContext: string;
}): Promise<{ reply: string; model: string }> {
  const model = getOpenAiModel();
  const safeTurns = buildChatContents(params.messages).map<OpenAiMessage>((turn) => ({
    role: turn.role === 'model' ? 'assistant' : 'user',
    content: turn.parts[0]?.text || '',
  }));

  const res = await fetch(OPENAI_CHAT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.openAiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: params.systemContext }, ...safeTurns],
      temperature: 0.4,
    }),
    signal: AbortSignal.timeout(45_000),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw toOpenAiError(res.status, rawText);
  }
  const data = JSON.parse(rawText) as {
    choices?: Array<{ message?: { content?: string } }>;
  };
  const reply = (data.choices?.[0]?.message?.content || '').trim();
  if (!reply) {
    throw new Error('Prosmack AI returned an empty response. Please try again.');
  }
  return { reply, model };
}

async function streamOpenAiText(params: {
  openAiKey: string;
  messages: AiChatTurn[];
  systemContext: string;
  onDelta: (chunkText: string) => void;
}): Promise<{ reply: string; model: string }> {
  const model = getOpenAiModel();
  const safeTurns = buildChatContents(params.messages).map<OpenAiMessage>((turn) => ({
    role: turn.role === 'model' ? 'assistant' : 'user',
    content: turn.parts[0]?.text || '',
  }));

  const res = await fetch(OPENAI_CHAT_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.openAiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      messages: [{ role: 'system', content: params.systemContext }, ...safeTurns],
      temperature: 0.4,
      stream: true,
    }),
    signal: AbortSignal.timeout(60_000),
  });

  if (!res.ok || !res.body) {
    const bodyText = await res.text().catch(() => '');
    throw toOpenAiError(res.status, bodyText);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';

  const processEventBlock = (block: string) => {
    for (const rawLine of block.split('\n')) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const parsed = JSON.parse(payload) as {
          choices?: Array<{ delta?: { content?: string } }>;
        };
        const piece = parsed.choices?.[0]?.delta?.content ?? '';
        if (piece) {
          fullText += piece;
          params.onDelta(piece);
        }
      } catch {
        // Ignore partial chunk JSON
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (value) {
      buffer += decoder.decode(value, { stream: !done });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        if (block.trim()) processEventBlock(block);
      }
    }
    if (done) {
      buffer += decoder.decode();
      if (buffer.trim()) processEventBlock(buffer);
      break;
    }
  }

  const reply = fullText.trim();
  if (!reply) {
    throw new Error('Prosmack AI returned an empty response. Please try again.');
  }
  return { reply, model };
}

const CATEGORY_CONTEXT: Record<NewsCategory, string> = {
  [NewsCategory.TAMIL_NADU]: 'Tamil Nadu politics, TN politicians, TN political parties, TN Assembly, and Tamil Nadu Government policies',
  [NewsCategory.POLITICS]: 'India national politics, Indian politicians, Parliament, Union Cabinet, and other state political developments',
  [NewsCategory.INTERNATIONAL]: 'Geopolitics, world leaders, international diplomacy, wars, tariffs, sanctions, and global strategic affairs',
  [NewsCategory.BUSINESS]: 'Companies, corporate earnings, M&A, startups, funding, IPOs, markets, and industry moves',
  [NewsCategory.ECONOMY]: 'RBI monetary policy, GDP, inflation, GST, Union/State Budget, taxation, trade balance, and macroeconomic policy',
  [NewsCategory.TECHNOLOGY]: 'Artificial Intelligence, semiconductors, ISRO/space, cybersecurity, robotics, cloud, and digital technology',
};

export async function generateLiveNewsIntelligence(params: {
  category: NewsCategory;
  language: NewsLanguage;
  keywords: string[];
}): Promise<NewsArticle[]> {
  const { gemini, openAiKey } = requireAnyAiProvider();
  const langInstruction =
    params.language === 'ta'
      ? 'Write ALL text fields (headline, threeLineSummary, whyItMatters, businessOpportunity, politicalOrIndustryImplications) in crisp, natural Tamil (தமிழ்). Keep source name recognizable.'
      : 'Write ALL text fields in sharp, executive English.';

  const keywordFocus =
    params.keywords.length > 0
      ? `Pay special attention to developments involving these tracked keywords if relevant: ${params.keywords.join(', ')}.`
      : '';

  const prompt = `You are Prosmack Intelligence Newsroom, a high-trust strategic intelligence desk based in India.
Search the latest real news for category "${params.category}" covering: ${CATEGORY_CONTEXT[params.category]}.
${keywordFocus}
${langInstruction}

Return 3 distinct, non-duplicate, high-impact news intelligence items as a JSON array.
Every item MUST include:
1. headline: concise news headline
2. source: reputable publication name
3. publishedAt: ISO-8601 timestamp or recent date string
4. threeLineSummary: array of exactly 3 crisp sentences summarizing the event
5. whyItMatters: why this news matters strategically
6. businessOpportunity: concrete business, branding, investment, or market opportunity
7. politicalOrIndustryImplications: political or industry-wide implications
8. originalUrl: verified https URL from the source
9. isBreaking: boolean (true only if urgent breaking development)
10. tags: array of 2-4 concise tags`;

  if (!gemini && openAiKey) {
    const openAiRes = await callOpenAiJson({
      openAiKey,
      prompt: `${prompt}\n\nReturn a JSON object with an "items" array containing those 3 items.`,
    });
    const parsedObj = JSON.parse(openAiRes.text) as { items?: Array<Partial<NewsArticle>> };
    const parsed = Array.isArray(parsedObj.items) ? parsedObj.items : [];
    return parsed.slice(0, 4).map((item) => {
      const safeUrl = sanitizeExternalUrl(item.originalUrl || 'https://news.google.com');
      const summaryArr = Array.isArray(item.threeLineSummary) ? item.threeLineSummary.filter(Boolean).slice(0, 3) : [];
      while (summaryArr.length < 3) {
        summaryArr.push(item.whyItMatters || 'Key strategic development tracked by Prosmack Intelligence.');
      }
      return {
        id: `ai-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
        category: params.category,
        language: params.language,
        headline: String(item.headline || 'Untitled Intelligence Item').slice(0, 240),
        source: String(item.source || 'Prosmack News Wire').slice(0, 80),
        publishedAt:
          item.publishedAt && !Number.isNaN(Date.parse(item.publishedAt))
            ? new Date(item.publishedAt).toISOString()
            : new Date().toISOString(),
        threeLineSummary: summaryArr,
        whyItMatters: String(item.whyItMatters || '').slice(0, 500),
        businessOpportunity: String(item.businessOpportunity || '').slice(0, 500),
        politicalOrIndustryImplications: String(item.politicalOrIndustryImplications || '').slice(0, 500),
        originalUrl: safeUrl !== '#' ? safeUrl : 'https://news.google.com',
        isBreaking: Boolean(item.isBreaking),
        tags: Array.isArray(item.tags) ? item.tags.slice(0, 4).map(String) : [params.category],
        aiGenerated: true,
      };
    });
  }

  const ai = gemini!;
  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      tools: [{ googleSearch: {} }],
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.ARRAY,
        items: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING },
            source: { type: Type.STRING },
            publishedAt: { type: Type.STRING },
            threeLineSummary: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
            whyItMatters: { type: Type.STRING },
            businessOpportunity: { type: Type.STRING },
            politicalOrIndustryImplications: { type: Type.STRING },
            originalUrl: { type: Type.STRING },
            isBreaking: { type: Type.BOOLEAN },
            tags: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          required: [
            'headline',
            'source',
            'publishedAt',
            'threeLineSummary',
            'whyItMatters',
            'businessOpportunity',
            'politicalOrIndustryImplications',
            'originalUrl',
            'isBreaking',
            'tags',
          ],
        },
      },
    },
  });

  const groundingChunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
  const groundingUrls = groundingChunks
    .map((c) => c.web?.uri)
    .filter((u): u is string => typeof u === 'string' && u.startsWith('http'));

  const rawText = (response.text ?? '[]').trim();
  const parsed = JSON.parse(rawText) as Array<Partial<NewsArticle>>;
  if (!Array.isArray(parsed)) return [];

  return parsed.slice(0, 4).map((item, idx) => {
    const candidateUrl = sanitizeExternalUrl(item.originalUrl || groundingUrls[idx] || '');
    const safeUrl = candidateUrl !== '#' ? candidateUrl : sanitizeExternalUrl(groundingUrls[0] || 'https://news.google.com');
    const summaryArr = Array.isArray(item.threeLineSummary) ? item.threeLineSummary.filter(Boolean).slice(0, 3) : [];
    while (summaryArr.length < 3) {
      summaryArr.push(item.whyItMatters || 'Key strategic development tracked by Prosmack Intelligence.');
    }
    return {
      id: `ai-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      category: params.category,
      language: params.language,
      headline: String(item.headline || 'Untitled Intelligence Item').slice(0, 240),
      source: String(item.source || 'Prosmack News Wire').slice(0, 80),
      publishedAt: item.publishedAt && !Number.isNaN(Date.parse(item.publishedAt))
        ? new Date(item.publishedAt).toISOString()
        : new Date().toISOString(),
      threeLineSummary: summaryArr,
      whyItMatters: String(item.whyItMatters || '').slice(0, 500),
      businessOpportunity: String(item.businessOpportunity || '').slice(0, 500),
      politicalOrIndustryImplications: String(item.politicalOrIndustryImplications || '').slice(0, 500),
      originalUrl: safeUrl,
      isBreaking: Boolean(item.isBreaking),
      tags: Array.isArray(item.tags) ? item.tags.slice(0, 4).map(String) : [params.category],
      aiGenerated: true,
    };
  });
}

export async function generateDailyBriefing(params: {
  slot: 'morning_7am' | 'evening_7pm';
  language: NewsLanguage;
  articles: NewsArticle[];
}): Promise<DailyBriefing> {
  const { gemini, openAiKey } = requireAnyAiProvider();
  const slotLabel = params.slot === 'morning_7am' ? '7:00 AM Daily Morning Briefing' : '7:00 PM Evening News Summary';
  const langRule =
    params.language === 'ta'
      ? 'Respond completely in crisp executive Tamil (தமிழ்).'
      : 'Respond in crisp executive English.';

  const headlinesContext = params.articles
    .slice(0, 8)
    .map((a, i) => `${i + 1}. [${a.category}] ${a.headline} — Opportunity: ${a.businessOpportunity}`)
    .join('\n');

  const prompt = `Generate the Prosmack Intelligence ${slotLabel} based on today's newsroom desk:\n${headlinesContext}\n\n${langRule}\n\nReturn JSON with keys: "title" (string), "executiveOverview" (string), "topTakeaways" (array of 3-4 strings), "opportunityRadar" (string).`;

  let rawJsonText = '{}';
  if (gemini) {
    try {
      const response = await gemini.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              title: { type: Type.STRING },
              executiveOverview: { type: Type.STRING },
              topTakeaways: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              opportunityRadar: { type: Type.STRING },
            },
            required: ['title', 'executiveOverview', 'topTakeaways', 'opportunityRadar'],
          },
        },
      });
      rawJsonText = (response.text ?? '{}').trim();
    } catch (err) {
      if (!openAiKey) throw new Error(formatGeminiError(err));
      rawJsonText = (await callOpenAiJson({ openAiKey, prompt })).text;
    }
  } else if (openAiKey) {
    rawJsonText = (await callOpenAiJson({ openAiKey, prompt })).text;
  }

  const data = JSON.parse(rawJsonText) as {
    title?: string;
    executiveOverview?: string;
    topTakeaways?: string[];
    opportunityRadar?: string;
  };

  return {
    id: `brf-${params.slot}-${Date.now()}`,
    slot: params.slot,
    date: new Date().toISOString().slice(0, 10),
    language: params.language,
    title: data.title || slotLabel,
    executiveOverview: data.executiveOverview || '',
    topTakeaways: Array.isArray(data.topTakeaways) ? data.topTakeaways.slice(0, 4) : [],
    opportunityRadar: data.opportunityRadar || '',
    generatedAt: new Date().toISOString(),
  };
}

export interface AiChatTurn {
  role: 'user' | 'model';
  text: string;
}

export interface AttendanceAiInsights {
  executiveSummary: string;
  punctualityHighlights: string[];
  attentionAreas: string[];
  recommendations: string[];
  generatedAt: string;
}

function buildChatContents(messages: AiChatTurn[]) {
  const safeMessages = messages
    .filter((m) => (m.role === 'user' || m.role === 'model') && typeof m.text === 'string' && m.text.trim())
    .slice(-10);

  if (safeMessages.length === 0) {
    throw new Error('Please enter a message for Prosmack AI.');
  }

  return safeMessages.map((m) => ({
    role: m.role,
    parts: [{ text: m.text.trim().slice(0, 3000) }],
  }));
}

export async function streamProsmackAiChat(params: {
  messages: AiChatTurn[];
  systemContext: string;
  onDelta: (chunkText: string) => void;
}): Promise<{ reply: string; model: string }> {
  const { gemini, openAiKey } = requireAnyAiProvider();

  if (!gemini && openAiKey) {
    return streamOpenAiText({
      openAiKey,
      messages: params.messages,
      systemContext: params.systemContext,
      onDelta: params.onDelta,
    });
  }

  const ai = gemini!;
  const contents = buildChatContents(params.messages);

  const runStream = async (model: string, thinkingLevel: ThinkingLevel): Promise<string> => {
    const stream = await ai.models.generateContentStream({
      model,
      contents,
      config: {
        systemInstruction: params.systemContext,
        thinkingConfig: { thinkingLevel },
      },
    });
    let fullText = '';
    for await (const chunk of stream) {
      const piece = chunk.text ?? '';
      if (piece) {
        fullText += piece;
        params.onDelta(piece);
      }
    }
    return fullText.trim();
  };

  try {
    const reply = await runStream(FAST_AI_MODEL, ThinkingLevel.MINIMAL);
    if (!reply) throw new Error('Prosmack AI returned an empty response. Please try again.');
    return { reply, model: FAST_AI_MODEL };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err || '');
    if (/404|NOT_FOUND|503|500|UNAVAILABLE|high demand|overloaded|invalid|unsupported/i.test(msg)) {
      try {
        const fallbackReply = await runStream(FALLBACK_AI_MODEL, ThinkingLevel.LOW);
        if (!fallbackReply) throw new Error('Prosmack AI returned an empty response. Please try again.');
        return { reply: fallbackReply, model: FALLBACK_AI_MODEL };
      } catch (fallbackErr) {
        if (openAiKey) {
          return streamOpenAiText({
            openAiKey,
            messages: params.messages,
            systemContext: params.systemContext,
            onDelta: params.onDelta,
          });
        }
        throw new Error(formatGeminiError(fallbackErr));
      }
    }
    if (openAiKey) {
      return streamOpenAiText({
        openAiKey,
        messages: params.messages,
        systemContext: params.systemContext,
        onDelta: params.onDelta,
      });
    }
    throw new Error(formatGeminiError(err));
  }
}

export async function runProsmackAiChat(params: {
  messages: AiChatTurn[];
  systemContext: string;
}): Promise<{ reply: string; model: string }> {
  const { gemini, openAiKey } = requireAnyAiProvider();

  if (!gemini && openAiKey) {
    return callOpenAiText({
      openAiKey,
      messages: params.messages,
      systemContext: params.systemContext,
    });
  }

  const ai = gemini!;
  const contents = buildChatContents(params.messages);

  try {
    const { response, model } = await callFastWithFallback(
      async () => ({
        model: FAST_AI_MODEL,
        response: await ai.models.generateContent({
          model: FAST_AI_MODEL,
          contents,
          config: {
            systemInstruction: params.systemContext,
            thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
          },
        }),
      }),
      async () => ({
        model: FALLBACK_AI_MODEL,
        response: await ai.models.generateContent({
          model: FALLBACK_AI_MODEL,
          contents,
          config: {
            systemInstruction: params.systemContext,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        }),
      })
    );

    const reply = (response.text ?? '').trim();
    if (!reply) {
      throw new Error('Prosmack AI returned an empty response. Please try again.');
    }
    return { reply, model };
  } catch (err) {
    if (openAiKey) {
      return callOpenAiText({
        openAiKey,
        messages: params.messages,
        systemContext: params.systemContext,
      });
    }
    throw new Error(formatGeminiError(err));
  }
}

export async function generateAttendanceCalendarInsights(params: {
  monthLabel: string;
  scopeLabel: string;
  summaryJson: string;
}): Promise<AttendanceAiInsights> {
  const { gemini, openAiKey } = requireAnyAiProvider();
  const prompt = `You are Prosmack Operations & HR Intelligence AI.
Analyze this calendar-wise attendance report for ${params.monthLabel} (${params.scopeLabel}):

${params.summaryJson}

Return structured, concise, actionable executive insights in JSON format:
- executiveSummary: 2-3 clear sentences summarizing overall attendance health, total hours, and work mode distribution.
- punctualityHighlights: 2-4 crisp bullet points highlighting strengths, top attendance consistency, or healthy office/remote balance.
- attentionAreas: 1-3 crisp bullet points noting absences, half-days, low hours, or patterns needing follow-up (or noting no major concerns if attendance is strong).
- recommendations: 2-3 concrete operational actions for the team.`;

  let rawText = '{}';
  if (!gemini && openAiKey) {
    rawText = (await callOpenAiJson({ openAiKey, prompt })).text;
  } else {
    const ai = gemini!;
    const schemaConfig = {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveSummary: { type: Type.STRING },
          punctualityHighlights: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          attentionAreas: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          recommendations: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['executiveSummary', 'punctualityHighlights', 'attentionAreas', 'recommendations'],
      },
    };

    try {
      const response = await callFastWithFallback(
        () =>
          ai.models.generateContent({
            model: FAST_AI_MODEL,
            contents: prompt,
            config: {
              ...schemaConfig,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            },
          }),
        () =>
          ai.models.generateContent({
            model: FALLBACK_AI_MODEL,
            contents: prompt,
            config: {
              ...schemaConfig,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          })
      );
      rawText = (response.text ?? '{}').trim();
    } catch (err) {
      if (!openAiKey) throw new Error(formatGeminiError(err));
      rawText = (await callOpenAiJson({ openAiKey, prompt })).text;
    }
  }

  const parsed = JSON.parse(rawText) as Partial<AttendanceAiInsights>;
  return {
    executiveSummary: String(parsed.executiveSummary || 'Attendance report analyzed.').slice(0, 800),
    punctualityHighlights: Array.isArray(parsed.punctualityHighlights)
      ? parsed.punctualityHighlights.slice(0, 4).map(String)
      : [],
    attentionAreas: Array.isArray(parsed.attentionAreas)
      ? parsed.attentionAreas.slice(0, 4).map(String)
      : [],
    recommendations: Array.isArray(parsed.recommendations)
      ? parsed.recommendations.slice(0, 4).map(String)
      : [],
    generatedAt: new Date().toISOString(),
  };
}

export async function assistCrmWriting(params: {
  mode: 'task_brief' | 'daily_report';
  title?: string;
  client?: string;
  contextSummary: string;
}): Promise<Record<string, unknown>> {
  const { gemini, openAiKey } = requireAnyAiProvider();

  if (params.mode === 'task_brief') {
    const briefPrompt = `Draft a crisp, professional 2-sentence deliverable brief for an agency/office CRM task.
Task Title: ${params.title || 'Project Deliverable'}
Client/Project: ${params.client || 'Prosmack Client'}
Additional Context: ${params.contextSummary}
Return JSON with "description" (2 concise actionable sentences) and "suggestedPriority" ("high" | "medium" | "low").`;

    let rawBrief = '{}';
    if (!gemini && openAiKey) {
      rawBrief = (await callOpenAiJson({ openAiKey, prompt: briefPrompt })).text;
    } else {
      const ai = gemini!;
      const briefSchema = {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            description: { type: Type.STRING },
            suggestedPriority: { type: Type.STRING },
          },
          required: ['description', 'suggestedPriority'],
        },
      };

      try {
        const response = await callFastWithFallback(
          () =>
            ai.models.generateContent({
              model: FAST_AI_MODEL,
              contents: briefPrompt,
              config: { ...briefSchema, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
            }),
          () =>
            ai.models.generateContent({
              model: FALLBACK_AI_MODEL,
              contents: briefPrompt,
              config: { ...briefSchema, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
            })
        );
        rawBrief = (response.text ?? '{}').trim();
      } catch (err) {
        if (!openAiKey) throw new Error(formatGeminiError(err));
        rawBrief = (await callOpenAiJson({ openAiKey, prompt: briefPrompt })).text;
      }
    }

    const data = JSON.parse(rawBrief) as {
      description?: string;
      suggestedPriority?: string;
    };
    const prio =
      data.suggestedPriority === 'high' || data.suggestedPriority === 'low' || data.suggestedPriority === 'medium'
        ? data.suggestedPriority
        : 'medium';
    return {
      description: String(data.description || '').slice(0, 600),
      suggestedPriority: prio,
    };
  }

  const reportPrompt = `Draft a concise post-12 PM employee daily progress report based on this employee's live tasks and shift context:
${params.contextSummary}
Return JSON with:
- updatedStatus: short headline status (under 90 chars)
- briefDescription: 2-3 crisp sentences describing progress completed today
- additionalNotes: 1 short note on next step or dependency
- suggestedProgressPercent: integer 0..100 reflecting overall task progress`;

  let rawReport = '{}';
  if (!gemini && openAiKey) {
    rawReport = (await callOpenAiJson({ openAiKey, prompt: reportPrompt })).text;
  } else {
    const ai = gemini!;
    const reportSchema = {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          updatedStatus: { type: Type.STRING },
          briefDescription: { type: Type.STRING },
          additionalNotes: { type: Type.STRING },
          suggestedProgressPercent: { type: Type.INTEGER },
        },
        required: ['updatedStatus', 'briefDescription', 'additionalNotes', 'suggestedProgressPercent'],
      },
    };

    try {
      const response = await callFastWithFallback(
        () =>
          ai.models.generateContent({
            model: FAST_AI_MODEL,
            contents: reportPrompt,
            config: { ...reportSchema, thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } },
          }),
        () =>
          ai.models.generateContent({
            model: FALLBACK_AI_MODEL,
            contents: reportPrompt,
            config: { ...reportSchema, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
          })
      );
      rawReport = (response.text ?? '{}').trim();
    } catch (err) {
      if (!openAiKey) throw new Error(formatGeminiError(err));
      rawReport = (await callOpenAiJson({ openAiKey, prompt: reportPrompt })).text;
    }
  }

  const data = JSON.parse(rawReport) as {
    updatedStatus?: string;
    briefDescription?: string;
    additionalNotes?: string;
    suggestedProgressPercent?: number;
  };
  const rawPct = typeof data.suggestedProgressPercent === 'number' ? data.suggestedProgressPercent : 75;
  const clampedPct = Math.max(0, Math.min(100, Math.round(rawPct / 5) * 5));

  return {
    updatedStatus: String(data.updatedStatus || '').slice(0, 140),
    briefDescription: String(data.briefDescription || '').slice(0, 800),
    additionalNotes: String(data.additionalNotes || '').slice(0, 400),
    suggestedProgressPercent: clampedPct,
  };
}

export async function analyzeAndSplitProjectByRole(params: {
  title: string;
  clientOrProject: string;
  description: string;
  dueDate: string;
  priority: 'high' | 'medium' | 'low';
  employees: Array<{
    id: string;
    name: string;
    designation: string;
    department: string;
    activeProjectCount?: number;
    atProjectLimit?: boolean;
  }>;
}): Promise<{
  raw: {
    projectSummary?: string;
    requiredRoles?: string[];
    subtasks?: Array<{
      title?: string;
      description?: string;
      requiredRole?: string;
      assignedToId?: string;
      priority?: string;
      dueDate?: string;
      rationale?: string;
    }>;
    unfilledRoles?: Array<{
      role?: string;
      reason?: string;
      suggestedDeliverable?: string;
    }>;
  };
  model: string;
}> {
  const { gemini, openAiKey } = requireAnyAiProvider();
  const rosterLines = params.employees
    .map(
      (emp) =>
        `- id: "${emp.id}" | name: "${emp.name}" | role/designation: "${emp.designation}" | department: "${emp.department}" | activeProjects: ${emp.activeProjectCount ?? 0}/3${emp.atProjectLimit ? ' [AT 3-PROJECT LIMIT — DO NOT ASSIGN NEW PROJECT]' : ' [AVAILABLE]'}`
    )
    .join('\n');

  const todayIso = new Date().toISOString().slice(0, 10);
  const prompt = `You are Prosmack AI Project Delivery Architect for an agency & corporate operations team.
Analyze the incoming project below, identify the exact specialist roles required to complete it, split the project into concrete, non-overlapping role-specific deliverables, and assign each deliverable to the best matching active employee from the roster based on their role/designation and department.

Project Details:
- Today's Date: ${todayIso}
- Project Title: ${params.title}
- Client / Account: ${params.clientOrProject || 'Prosmack Client'}
- Project Brief: ${params.description || 'Deliver a complete, production-ready outcome aligned with the project title.'}
- Target Due Date: ${params.dueDate}
- Overall Priority: ${params.priority}

Active Employee Roster:
${rosterLines}

Strict Rules:
1. Only assign work to roles genuinely required by this project. Do NOT force unrelated employees onto the project just because they are on the roster.
2. Break the project into 1 to 6 clear, actionable sub-tasks (one or more per required role as appropriate).
3. For each sub-task in "subtasks", set "assignedToId" to the EXACT "id" string of the best matching AVAILABLE employee from the roster above.
4. NEVER assign work to an employee marked [AT 3-PROJECT LIMIT]. Each individual employee can hold at most 3 active projects. If the only matching specialist is at the 3-project limit, put that role in "unfilledRoles" with reason explaining they are at capacity.
5. Match employees strictly by their role/designation and department expertise (e.g., UI/UX Designer for UI design, Full-Stack Developer for engineering/coding, Video Editor for video production, Copywriter/Strategist for copy/campaign, SEO/Marketer for growth/marketing).
6. If the project clearly requires a specialist role that NO available employee on the roster fits, do NOT assign that work to an unrelated person—put it in "unfilledRoles" with the missing role, reason, and suggestedDeliverable.
7. Each sub-task title must be concise (under 100 chars) and clearly indicate the deliverable. Each description should be 1-2 crisp actionable sentences.
8. Set each sub-task "dueDate" in YYYY-MM-DD format strictly between ${todayIso} and ${params.dueDate} (inclusive), and "priority" as "high", "medium", or "low".

Return a JSON object with keys: "projectSummary" (string), "requiredRoles" (string[]), "subtasks" (array of objects with title, description, requiredRole, assignedToId, priority, dueDate, rationale), and "unfilledRoles" (array of objects with role, reason, suggestedDeliverable).`;

  let rawText = '{}';
  let usedModel = getOpenAiModel();

  if (!gemini && openAiKey) {
    const openAiRes = await callOpenAiJson({ openAiKey, prompt });
    rawText = openAiRes.text;
    usedModel = openAiRes.model;
  } else {
    const ai = gemini!;
    const schemaConfig = {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          projectSummary: { type: Type.STRING },
          requiredRoles: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          subtasks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                description: { type: Type.STRING },
                requiredRole: { type: Type.STRING },
                assignedToId: { type: Type.STRING },
                priority: { type: Type.STRING },
                dueDate: { type: Type.STRING },
                rationale: { type: Type.STRING },
              },
              required: ['title', 'description', 'requiredRole', 'assignedToId', 'priority', 'dueDate', 'rationale'],
            },
          },
          unfilledRoles: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                role: { type: Type.STRING },
                reason: { type: Type.STRING },
                suggestedDeliverable: { type: Type.STRING },
              },
              required: ['role', 'reason', 'suggestedDeliverable'],
            },
          },
        },
        required: ['projectSummary', 'requiredRoles', 'subtasks', 'unfilledRoles'],
      },
    };

    try {
      const { response, model } = await callFastWithFallback(
        async () => ({
          model: FAST_AI_MODEL,
          response: await ai.models.generateContent({
            model: FAST_AI_MODEL,
            contents: prompt,
            config: {
              ...schemaConfig,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            },
          }),
        }),
        async () => ({
          model: FALLBACK_AI_MODEL,
          response: await ai.models.generateContent({
            model: FALLBACK_AI_MODEL,
            contents: prompt,
            config: {
              ...schemaConfig,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
        })
      );
      rawText = (response.text ?? '{}').trim();
      usedModel = model;
    } catch (err) {
      if (!openAiKey) throw new Error(formatGeminiError(err));
      const openAiRes = await callOpenAiJson({ openAiKey, prompt });
      rawText = openAiRes.text;
      usedModel = openAiRes.model;
    }
  }

  const parsed = JSON.parse(rawText) as {
    projectSummary?: string;
    requiredRoles?: string[];
    subtasks?: Array<{
      title?: string;
      description?: string;
      requiredRole?: string;
      assignedToId?: string;
      priority?: string;
      dueDate?: string;
      rationale?: string;
    }>;
    unfilledRoles?: Array<{
      role?: string;
      reason?: string;
      suggestedDeliverable?: string;
    }>;
  };

  return { raw: parsed, model: usedModel };
}

export async function generateAiWorkSchedule(params: {
  weekStart: string;
  weekEnd: string;
  weekDays: Array<{ date: string; dayName: string }>;
  focusNote?: string;
  employees: Array<{
    id: string;
    name: string;
    designation: string;
    department: string;
    tasks: Array<{
      id: string;
      title: string;
      clientOrProject: string;
      priority: 'high' | 'medium' | 'low';
      dueDate: string;
      progressPercent: number;
      status: string;
    }>;
    preservedSlots: Array<{
      date: string;
      dayOfWeek: string;
      taskTitle: string;
    }>;
  }>;
}): Promise<{
  scheduleSummary: string;
  blocks: Array<{
    userId?: string;
    taskId?: string;
    taskTitle?: string;
    clientOrProject?: string;
    date?: string;
    dayOfWeek?: string;
    priority?: string;
    notes?: string;
    aiRationale?: string;
  }>;
  model: string;
}> {
  const { gemini, openAiKey } = requireAnyAiProvider();

  const weekCalendarLines = params.weekDays
    .map((d) => `  - ${d.dayName}: ${d.date}`)
    .join('\n');

  const employeeSpecs = params.employees
    .map((emp) => {
      const taskLines =
        emp.tasks.length > 0
          ? emp.tasks
              .map(
                (t) =>
                  `    - taskId: "${t.id}" | title: "${t.title}" | project: "${t.clientOrProject}" | priority: ${t.priority} | due: ${t.dueDate} | progress: ${t.progressPercent}% | status: ${t.status}`
              )
              .join('\n')
          : '    - (No open tasks assigned yet — schedule 3 purposeful role-aligned weekly milestones across Monday–Friday for readiness, planning, and quality review)';

      const preservedLines =
        emp.preservedSlots.length > 0
          ? emp.preservedSlots
              .map((s) => `    - ALREADY COMPLETED: ${s.dayOfWeek} (${s.date}) — ${s.taskTitle}`)
              .join('\n')
          : '    - None';

      return `Employee: id="${emp.id}" | name="${emp.name}" | role="${emp.designation}" | dept="${emp.department}"
  Active Tasks:
${taskLines}
  Already Completed This Week:
${preservedLines}`;
    })
    .join('\n\n');

  const prompt = `You are the Prosmack Operations Scheduler.
Automatically build a realistic, well-paced, WEEK-BASED (day-by-day, NOT hour-based) work schedule for the workweek ${params.weekStart} to ${params.weekEnd}.

Workweek Calendar (use ONLY these exact dates and weekday names):
${weekCalendarLines}
${params.focusNote ? `\nAdmin Focus Instruction: ${params.focusNote}\n` : ''}
Team & Workload Context:
${employeeSpecs}

Strict Weekly Scheduling Rules:
1. Build a WEEK-BASED schedule (Monday through Saturday). NEVER mention hourly time slots or clock hours anywhere.
2. Create 3 to 6 day-level weekly milestones per employee distributed across Monday–Saturday (one milestone per day or balanced across the week based on each task's due date).
3. Place "correction_requested", "high" priority, and earliest due-date deliverables early in the week (Monday–Wednesday), and QA, refinements, handovers, and wrap-ups later in the week (Thursday–Saturday).
4. Do NOT duplicate any ALREADY COMPLETED milestone listed above.
5. Set "userId" to the EXACT employee id string, "date" to one of the exact YYYY-MM-DD dates from the Workweek Calendar above, and "dayOfWeek" to its matching weekday name ("Monday".."Saturday").
6. When scheduling an assigned task, set "taskId" to that exact taskId string; otherwise set "taskId" to "".
7. Make every milestone's "taskTitle" crisp (under 90 chars), "notes" concrete and actionable (what deliverable to finish on that day of the week), and "aiRationale" a 1-sentence reason why this day of the week was selected. Do not mention "AI" or clock hours in scheduleSummary, notes, or aiRationale.

Return a JSON object with "scheduleSummary" (string) and "blocks" (array of objects with userId, taskId, taskTitle, clientOrProject, date, dayOfWeek, priority, notes, aiRationale).`;

  let rawText = '{}';
  let usedModel = getOpenAiModel();

  if (!gemini && openAiKey) {
    const openAiRes = await callOpenAiJson({ openAiKey, prompt });
    rawText = openAiRes.text;
    usedModel = openAiRes.model;
  } else {
    const ai = gemini!;
    const schemaConfig = {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          scheduleSummary: { type: Type.STRING },
          blocks: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                userId: { type: Type.STRING },
                taskId: { type: Type.STRING },
                taskTitle: { type: Type.STRING },
                clientOrProject: { type: Type.STRING },
                date: { type: Type.STRING },
                dayOfWeek: { type: Type.STRING },
                priority: { type: Type.STRING },
                notes: { type: Type.STRING },
                aiRationale: { type: Type.STRING },
              },
              required: [
                'userId',
                'taskId',
                'taskTitle',
                'clientOrProject',
                'date',
                'dayOfWeek',
                'priority',
                'notes',
                'aiRationale',
              ],
            },
          },
        },
        required: ['scheduleSummary', 'blocks'],
      },
    };

    try {
      const { response, model } = await callFastWithFallback(
        async () => ({
          model: FAST_AI_MODEL,
          response: await ai.models.generateContent({
            model: FAST_AI_MODEL,
            contents: prompt,
            config: {
              ...schemaConfig,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
            },
          }),
        }),
        async () => ({
          model: FALLBACK_AI_MODEL,
          response: await ai.models.generateContent({
            model: FALLBACK_AI_MODEL,
            contents: prompt,
            config: {
              ...schemaConfig,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            },
          }),
        })
      );
      rawText = (response.text ?? '{}').trim();
      usedModel = model;
    } catch (err) {
      if (!openAiKey) throw new Error(formatGeminiError(err));
      const openAiRes = await callOpenAiJson({ openAiKey, prompt });
      rawText = openAiRes.text;
      usedModel = openAiRes.model;
    }
  }

  const parsed = JSON.parse(rawText) as {
    scheduleSummary?: string;
    blocks?: Array<{
      userId?: string;
      taskId?: string;
      taskTitle?: string;
      clientOrProject?: string;
      date?: string;
      dayOfWeek?: string;
      priority?: string;
      notes?: string;
      aiRationale?: string;
    }>;
  };

  return {
    scheduleSummary: String(
      parsed.scheduleSummary || `Weekly work schedule generated for ${params.weekStart} to ${params.weekEnd}.`
    ).slice(0, 400),
    blocks: Array.isArray(parsed.blocks) ? parsed.blocks : [],
    model: usedModel,
  };
}




