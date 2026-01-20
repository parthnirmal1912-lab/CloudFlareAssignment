/**
 * Cloudflare Workers - Feedback Aggregation Dashboard
 * Product Manager Intern Assignment
 */

// CORS headers
const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};

/**
 * Caching helpers (Workers KV + Cache API)
 * - Uses `env.CACHE` KV binding if present
 * - Always uses `caches.default` for fast edge cache
 */
const CACHE_VERSION_KEY = 'feedback_cache_version';
const DEFAULT_CACHE_TTL_SECONDS = 30;

function hasKVCache(env) {
  return !!(env && env.CACHE && typeof env.CACHE.get === 'function' && typeof env.CACHE.put === 'function');
}

async function getCacheVersion(env) {
  if (!hasKVCache(env)) return '0';
  return (await env.CACHE.get(CACHE_VERSION_KEY)) || '0';
}

async function bumpCacheVersion(env) {
  if (!hasKVCache(env)) return;
  await env.CACHE.put(CACHE_VERSION_KEY, String(Date.now()));
}

function jsonResponse(data, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    headers: {
      ...corsHeaders,
      'Content-Type': 'application/json',
      ...extraHeaders,
    },
  });
}

async function cachedJson({ request, env, ctx, cachePrefix, compute, ttlSeconds = DEFAULT_CACHE_TTL_SECONDS }) {
  const url = new URL(request.url);
  const version = await getCacheVersion(env);

  // Versioned cache key (KV + Cache API)
  const cacheUrl = new URL(request.url);
  cacheUrl.searchParams.set('__v', version);
  const cacheKeyRequest = new Request(cacheUrl.toString(), { method: 'GET' });
  const kvKey = `${cachePrefix}:${version}:${url.pathname}?${url.searchParams.toString()}`;

  // 1) Edge cache hit
  const edgeHit = await caches.default.match(cacheKeyRequest);
  if (edgeHit) {
    const h = new Headers(edgeHit.headers);
    h.set('X-Cache', 'EDGE-HIT');
    return new Response(edgeHit.body, {
      status: edgeHit.status,
      statusText: edgeHit.statusText,
      headers: h,
    });
  }

  // 2) KV cache hit (if bound)
  if (hasKVCache(env)) {
    const kvHit = await env.CACHE.get(kvKey);
    if (kvHit) {
      const resp = jsonResponse(JSON.parse(kvHit), {
        'Cache-Control': `public, max-age=0, s-maxage=${ttlSeconds}`,
        'X-Cache': 'KV-HIT',
      });
      // Write-through to edge cache so subsequent hits are instant
      try {
        await caches.default.put(cacheKeyRequest, resp.clone());
      } catch {}
      return resp;
    }
  }

  // 3) Compute
  const data = await compute();
  const resp = jsonResponse(data, {
    'Cache-Control': `public, max-age=0, s-maxage=${ttlSeconds}`,
    'X-Cache': 'MISS',
  });

  // Ensure edge cache is populated before returning so the very next request is fast.
  // KV write can stay async (non-blocking).
  try {
    await caches.default.put(cacheKeyRequest, resp.clone());
  } catch {}
  if (ctx && hasKVCache(env)) {
    ctx.waitUntil(env.CACHE.put(kvKey, JSON.stringify(data), { expirationTtl: ttlSeconds }));
  } else if (hasKVCache(env)) {
    try {
      await env.CACHE.put(kvKey, JSON.stringify(data), { expirationTtl: ttlSeconds });
    } catch {}
  }

  return resp;
}

/**
 * Analyze sentiment using Workers AI
 */
async function analyzeSentiment(env, text) {
  try {
    const response = await env.AI.run('@cf/huggingface/distilbert-sst-2-int8', {
      text: text,
    });
    
    // Response format: { label: 'POSITIVE' or 'NEGATIVE', score: 0.0-1.0 }
    const label = response.label || 'NEUTRAL';
    const score = response.score || 0.5;
    
    // Convert to our format
    let sentiment = 'Neutral';
    let sentimentScore = 0.5;
    
    if (label === 'POSITIVE') {
      sentiment = 'Positive';
      sentimentScore = score;
    } else if (label === 'NEGATIVE') {
      sentiment = 'Negative';
      sentimentScore = 1 - score; // Invert for negative
    }
    
    return { sentiment, sentimentScore };
  } catch (error) {
    console.error('Sentiment analysis error:', error);
    // Fallback to neutral if AI fails
    return { sentiment: 'Neutral', sentimentScore: 0.5 };
  }
}

/**
 * Extract themes using Workers AI (simplified - using text analysis)
 */
function parseThemeKeywords(raw) {
  if (!raw) return [];

  // Normalize common LLM verbose patterns into a clean comma list
  let text = String(raw)
    .replace(/\r/g, '\n')
    // drop leading "Themes:" etc. OR anything before a colon if it contains "theme/topic/keyword"
    .replace(/^[\s\S]*?(?:(?:keywords|themes|topics)[^:\n]*:)/i, '')
    .replace(/^[-*•\d.)\s]+/gm, '') // drop bullets/numbering
    .trim();

  // Split on commas or newlines
  const parts = text.split(/,|\n/).map(s => s.trim()).filter(Boolean);

  const cleaned = [];
  const seen = new Set();
  for (const p of parts) {
    // Keep short keyword-ish phrases; strip quotes and trailing punctuation
    let t = p
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/[.:;!?]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();

    // If model returned a full sentence, reduce to first 1–2 words
    const words = t.split(' ').filter(Boolean);
    if (words.length > 2) t = words.slice(0, 2).join(' ');

    // Hard truncate long tags
    if (t.length > 14) t = t.slice(0, 14).trim();

    const key = t.toLowerCase();
    if (!t || seen.has(key)) continue;
    seen.add(key);
    cleaned.push(t);
    if (cleaned.length >= 4) break;
  }
  return cleaned;
}

async function extractThemes(env, text) {
  try {
    // Use AI to generate a summary and extract key themes
    const response = await env.AI.run('@cf/meta/llama-3-8b-instruct', {
      messages: [
        {
          role: 'system',
          content:
            'Extract 3-4 short theme keywords (1-3 words each). Return ONLY a comma-separated list. No sentences, no explanations, no numbering.',
        },
        {
          role: 'user',
          content: text.substring(0, 500), // Limit length
        },
      ],
    });
    
    const themes = response.response || '';
    const parsed = parseThemeKeywords(themes);
    return parsed.length ? parsed : ['general'];
  } catch (error) {
    console.error('Theme extraction error:', error);
    // Fallback themes based on keywords
    const keywords = ['bug', 'feature', 'performance', 'ui', 'security', 'pricing', 'support'];
    return keywords.filter(k => text.toLowerCase().includes(k)).slice(0, 3);
  }
}

/**
 * Generate summary using Workers AI
 */
async function generateSummary(env, text) {
  try {
    const response = await env.AI.run('@cf/meta/llama-3-8b-instruct', {
      messages: [
        {
          role: 'system',
          content: 'Summarize this feedback in one short sentence.',
        },
        {
          role: 'user',
          content: text.substring(0, 500),
        },
      ],
    });
    
    return response.response || text.substring(0, 100) + '...';
  } catch (error) {
    console.error('Summary generation error:', error);
    return text.substring(0, 100) + '...';
  }
}

/**
 * Process feedback with AI analysis
 */
async function processFeedback(env, feedbackText) {
  const [sentimentResult, themes, summary] = await Promise.all([
    analyzeSentiment(env, feedbackText),
    extractThemes(env, feedbackText),
    generateSummary(env, feedbackText),
  ]);
  
  return {
    sentiment: sentimentResult.sentiment,
    sentimentScore: sentimentResult.sentimentScore,
    themes: themes.join(', '),
    summary: summary,
  };
}

function clampInt(n, min, max) {
  const x = parseInt(n, 10);
  if (Number.isNaN(x)) return null;
  return Math.max(min, Math.min(max, x));
}

function deriveUrgencyFromStars(stars) {
  // Lower stars = more urgent issue; higher stars = lower urgency
  if (stars <= 2) return 'High';
  if (stars === 3) return 'Medium';
  return 'Low';
}

async function predictStarRating(env, feedbackText, sentiment, sentimentScore) {
  // Best-effort AI rating prediction. Fallback to heuristic if AI fails.
  try {
    const response = await env.AI.run('@cf/meta/llama-3-8b-instruct', {
      messages: [
        {
          role: 'system',
          content:
            "You are rating user feedback for a product. Return ONLY a single integer 1-5 where 1=very unhappy/critical, 3=neutral, 5=very happy/praise. No extra text.",
        },
        {
          role: 'user',
          content: feedbackText.substring(0, 800),
        },
      ],
    });

    const raw = (response.response || '').trim();
    const match = raw.match(/[1-5]/);
    if (match) return { starRating: parseInt(match[0], 10), predicted: 1 };
  } catch (e) {
    // ignore, fall back
  }

  // Heuristic fallback using sentiment model
  if (sentiment === 'Positive') {
    // push towards 4-5
    return { starRating: sentimentScore >= 0.85 ? 5 : 4, predicted: 1 };
  }
  if (sentiment === 'Negative') {
    // push towards 1-2
    return { starRating: sentimentScore <= 0.25 ? 1 : 2, predicted: 1 };
  }
  return { starRating: 3, predicted: 1 };
}

/**
 * Get all feedback with optional filters
 */
async function getFeedback(env, filters = {}) {
  let query = 'SELECT * FROM feedback WHERE 1=1';
  const params = [];
  
  if (filters.source) {
    query += ' AND source = ?';
    params.push(filters.source);
  }
  
  if (filters.sentiment) {
    query += ' AND sentiment = ?';
    params.push(filters.sentiment);
  }
  
  if (filters.urgency) {
    query += ' AND urgency = ?';
    params.push(filters.urgency);
  }
  
  if (filters.search) {
    query += ' AND (feedback_text LIKE ? OR themes LIKE ? OR summary LIKE ?)';
    const searchTerm = `%${filters.search}%`;
    params.push(searchTerm, searchTerm, searchTerm);
  }

  if (filters.star_min) {
    query += ' AND star_rating >= ?';
    params.push(parseInt(filters.star_min, 10));
  }

  // Sorting
  const sort = filters.sort || 'recent';
  if (sort === 'stars_desc') {
    query += ' ORDER BY star_rating DESC, timestamp DESC';
  } else if (sort === 'stars_asc') {
    query += ' ORDER BY star_rating ASC, timestamp DESC';
  } else if (sort === 'smart') {
    // prioritize low-star negative feedback; then recent
    query +=
      " ORDER BY (CASE WHEN star_rating IS NULL THEN 3 ELSE star_rating END) ASC, (CASE WHEN sentiment='Negative' THEN 0 WHEN sentiment='Neutral' THEN 1 ELSE 2 END) ASC, timestamp DESC";
  } else {
    query += ' ORDER BY timestamp DESC';
  }
  
  query += ' LIMIT 100';
  
  const result = await env.DB.prepare(query).bind(...params).all();
  return result.results || [];
}

/**
 * Get statistics
 */
async function getStats(env) {
  const total = await env.DB.prepare('SELECT COUNT(*) as count FROM feedback').first();
  const bySentiment = await env.DB.prepare(
    'SELECT sentiment, COUNT(*) as count FROM feedback GROUP BY sentiment'
  ).all();
  const bySource = await env.DB.prepare(
    'SELECT source, COUNT(*) as count FROM feedback GROUP BY source'
  ).all();
  const byUrgency = await env.DB.prepare(
    'SELECT urgency, COUNT(*) as count FROM feedback GROUP BY urgency'
  ).all();
  
  return {
    total: total?.count || 0,
    bySentiment: (bySentiment.results || []).reduce((acc, row) => {
      acc[row.sentiment] = row.count;
      return acc;
    }, {}),
    bySource: (bySource.results || []).reduce((acc, row) => {
      acc[row.source] = row.count;
      return acc;
    }, {}),
    byUrgency: (byUrgency.results || []).reduce((acc, row) => {
      acc[row.urgency] = row.count;
      return acc;
    }, {}),
  };
}

/**
 * Get statistics for a filtered subset (same filters as /api/feedback)
 */
async function getStatsForFilters(env, filters = {}) {
  let where = 'WHERE 1=1';
  const params = [];

  if (filters.source) {
    where += ' AND source = ?';
    params.push(filters.source);
  }
  if (filters.sentiment) {
    where += ' AND sentiment = ?';
    params.push(filters.sentiment);
  }
  if (filters.urgency) {
    where += ' AND urgency = ?';
    params.push(filters.urgency);
  }
  if (filters.search) {
    where += ' AND (feedback_text LIKE ? OR themes LIKE ? OR summary LIKE ?)';
    const searchTerm = `%${filters.search}%`;
    params.push(searchTerm, searchTerm, searchTerm);
  }
  if (filters.star_min) {
    where += ' AND star_rating >= ?';
    params.push(parseInt(filters.star_min, 10));
  }

  const total = await env.DB.prepare(`SELECT COUNT(*) as count FROM feedback ${where}`).bind(...params).first();
  const bySentiment = await env.DB.prepare(
    `SELECT sentiment, COUNT(*) as count FROM feedback ${where} GROUP BY sentiment`
  ).bind(...params).all();
  const bySource = await env.DB.prepare(
    `SELECT source, COUNT(*) as count FROM feedback ${where} GROUP BY source`
  ).bind(...params).all();
  const byUrgency = await env.DB.prepare(
    `SELECT urgency, COUNT(*) as count FROM feedback ${where} GROUP BY urgency`
  ).bind(...params).all();

  return {
    total: total?.count || 0,
    bySentiment: (bySentiment.results || []).reduce((acc, row) => {
      acc[row.sentiment] = row.count;
      return acc;
    }, {}),
    bySource: (bySource.results || []).reduce((acc, row) => {
      acc[row.source] = row.count;
      return acc;
    }, {}),
    byUrgency: (byUrgency.results || []).reduce((acc, row) => {
      acc[row.urgency] = row.count;
      return acc;
    }, {}),
  };
}

/**
 * Add new feedback
 */
async function addFeedback(env, feedbackData) {
  const analysis = await processFeedback(env, feedbackData.feedback_text);

  // star rating: accept user-provided; otherwise predict via AI
  const providedStars = clampInt(feedbackData.star_rating, 1, 5);
  let starRating = providedStars;
  let starPredicted = 0;
  if (!starRating) {
    const predicted = await predictStarRating(env, feedbackData.feedback_text, analysis.sentiment, analysis.sentimentScore);
    starRating = predicted.starRating;
    starPredicted = predicted.predicted;
  }

  // derive urgency if not provided (Try page no longer provides urgency)
  const urgency = feedbackData.urgency || deriveUrgencyFromStars(starRating);
  
  const result = await env.DB.prepare(
    `INSERT INTO feedback (feedback_text, source, timestamp, urgency, sentiment, sentiment_score, themes, summary, star_rating, star_predicted)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    feedbackData.feedback_text,
    feedbackData.source || 'Manual',
    new Date().toISOString(),
    urgency,
    analysis.sentiment,
    analysis.sentimentScore,
    analysis.themes,
    analysis.summary,
    starRating,
    starPredicted
  ).run();
  
  return { id: result.meta.last_row_id, ...analysis, star_rating: starRating, star_predicted: starPredicted, urgency };
}

/**
 * Main request handler
 */
export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname;
    
    // Handle CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }
    
    // API Routes
    if (path.startsWith('/api/')) {
      return handleAPI(request, env, ctx, path);
    }
    
    // Serve dashboard HTML
    if (path === '/' || path === '/index.html') {
      return new Response(getDashboardHTML(), {
        headers: { ...corsHeaders, 'Content-Type': 'text/html' },
      });
    }
    
    return new Response('Not Found', { status: 404, headers: corsHeaders });
  },
};

/**
 * Handle API requests
 */
async function handleAPI(request, env, ctx, path) {
  try {
    // GET /api/feedback - Get all feedback
    if (path === '/api/feedback' && request.method === 'GET') {
      const url = new URL(request.url);
      const filters = {
        source: url.searchParams.get('source'),
        sentiment: url.searchParams.get('sentiment'),
        urgency: url.searchParams.get('urgency'),
        search: url.searchParams.get('search'),
        star_min: url.searchParams.get('star_min'),
        sort: url.searchParams.get('sort'),
      };

      return await cachedJson({
        request,
        env,
        ctx,
        cachePrefix: 'feedback',
        ttlSeconds: 30,
        compute: async () => await getFeedback(env, filters),
      });
    }
    
    // POST /api/feedback - Add new feedback
    if (path === '/api/feedback' && request.method === 'POST') {
      const data = await request.json();
      const result = await addFeedback(env, data);
      // Invalidate cached feedback/stats (KV-based version bump; edge cache uses version param)
      await bumpCacheVersion(env);
      return new Response(JSON.stringify(result), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        status: 201,
      });
    }
    
    // GET /api/stats - Get statistics
    if (path === '/api/stats' && request.method === 'GET') {
      const url = new URL(request.url);
      const filters = {
        source: url.searchParams.get('source'),
        sentiment: url.searchParams.get('sentiment'),
        urgency: url.searchParams.get('urgency'),
        search: url.searchParams.get('search'),
        star_min: url.searchParams.get('star_min'),
      };
      const anyFilter = !!(filters.source || filters.sentiment || filters.urgency || filters.search || filters.star_min);

      return await cachedJson({
        request,
        env,
        ctx,
        cachePrefix: 'stats',
        ttlSeconds: 30,
        compute: async () => (anyFilter ? await getStatsForFilters(env, filters) : await getStats(env)),
      });
    }
    
    return new Response('Not Found', { status: 404, headers: corsHeaders });
  } catch (error) {
    console.error('API Error:', error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
}

/**
 * Dashboard HTML
 */
function getDashboardHTML() {
  return `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Feedback Aggregation Dashboard</title>
    <script defer src="https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js"></script>
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        
        :root {
            --bg-primary: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            --bg-secondary: white;
            --text-primary: #333;
            --text-secondary: #666;
            --text-white: white;
            --border-color: #e0e0e0;
            --shadow: 0 10px 30px rgba(0,0,0,0.1);
            --shadow-small: 0 5px 15px rgba(0,0,0,0.1);
        }
        
        [data-theme="dark"] {
            --bg-primary: linear-gradient(135deg, #1a1a2e 0%, #16213e 100%);
            --bg-secondary: #1e1e2e;
            --text-primary: #e0e0e0;
            --text-secondary: #b0b0b0;
            --text-white: #e0e0e0;
            --border-color: #333;
            --shadow: 0 10px 30px rgba(0,0,0,0.5);
            --shadow-small: 0 5px 15px rgba(0,0,0,0.3);
        }
        
        body {
            font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Oxygen, Ubuntu, Cantarell, sans-serif;
            background: var(--bg-primary);
            min-height: 100vh;
            padding: 20px;
            color: var(--text-primary);
            transition: background 0.3s ease;
        }
        /* Utility layout classes (desktop-first; mobile overrides below) */
        .grid-2 {
            display: grid;
            grid-template-columns: 1fr 1fr;
            gap: 20px;
        }
        .grid-2.tight {
            gap: 15px;
        }
        .container {
            max-width: 1400px;
            margin: 0 auto;
        }
        .header {
            background: var(--bg-secondary);
            padding: 30px;
            border-radius: 15px;
            margin-bottom: 20px;
            box-shadow: var(--shadow);
            display: flex;
            justify-content: flex-start;
            align-items: center;
            gap: 16px;
            transition: background 0.3s ease;
        }
        .header-content {
            flex: 1;
        }
        h1 {
            color: var(--text-primary);
            margin-bottom: 10px;
            transition: color 0.3s ease;
        }
        .subtitle {
            color: var(--text-secondary);
            font-size: 14px;
            transition: color 0.3s ease;
        }
        .theme-toggle {
            background: var(--bg-secondary);
            border: 2px solid var(--border-color);
            color: var(--text-primary);
            padding: 10px 20px;
            border-radius: 8px;
            cursor: pointer;
            font-size: 16px;
            font-weight: 600;
            transition: all 0.3s ease;
            display: flex;
            align-items: center;
            gap: 8px;
        }
        .theme-toggle:hover {
            transform: translateY(-2px);
            box-shadow: var(--shadow-small);
        }
        [data-theme="dark"] .theme-toggle {
            background: #2d2d44;
            border-color: #444;
        }

        /* Hamburger + Side Menu */
        .hamburger {
            background: var(--bg-secondary);
            border: 2px solid var(--border-color);
            color: var(--text-primary);
            width: 44px;
            height: 44px;
            border-radius: 10px;
            cursor: pointer;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            font-size: 20px;
            transition: all 0.2s ease;
            flex: 0 0 auto;
        }
        .hamburger:hover {
            transform: translateY(-2px);
            box-shadow: var(--shadow-small);
        }
        .side-overlay {
            position: fixed;
            inset: 0;
            background: rgba(0,0,0,0.35);
            opacity: 0;
            pointer-events: none;
            transition: opacity 0.2s ease;
            z-index: 1000;
        }
        .side-overlay.open {
            opacity: 1;
            pointer-events: auto;
        }
        .side-menu {
            position: fixed;
            top: 0;
            left: 0;
            height: 100%;
            width: 320px;
            max-width: 85vw;
            background: var(--bg-secondary);
            box-shadow: 0 20px 60px rgba(0,0,0,0.35);
            transform: translateX(-110%);
            transition: transform 0.25s ease;
            z-index: 1001;
            padding: 18px;
            display: flex;
            flex-direction: column;
            gap: 14px;
        }
        .side-menu.open {
            transform: translateX(0);
        }
        [data-theme="dark"] .side-menu {
            background: #1e1e2e;
        }
        .side-menu-header {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
        }
        .side-menu-title {
            font-weight: 800;
            color: var(--text-primary);
        }
        .side-close {
            background: transparent;
            border: 1px solid var(--border-color);
            color: var(--text-primary);
            width: 38px;
            height: 38px;
            border-radius: 10px;
            cursor: pointer;
        }
        .side-actions {
            display: flex;
            flex-direction: column;
            gap: 10px;
            margin-top: 8px;
        }
        .menu-item {
            width: 100%;
            padding: 12px 14px;
            border-radius: 12px;
            border: 1px solid var(--border-color);
            background: rgba(102,126,234,0.08);
            color: var(--text-primary);
            cursor: pointer;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 10px;
            font-weight: 700;
        }
        [data-theme="dark"] .menu-item {
            background: rgba(102,126,234,0.18);
            border-color: #444;
        }
        .menu-item:hover {
            box-shadow: var(--shadow-small);
            transform: translateY(-1px);
        }
        .menu-item small {
            font-weight: 600;
            color: var(--text-secondary);
        }
        .section {
            background: var(--bg-secondary);
            padding: 25px;
            border-radius: 15px;
            margin-bottom: 20px;
            box-shadow: var(--shadow-small);
            transition: background 0.3s ease;
        }
        .section-title {
            font-size: 20px;
            font-weight: 600;
            margin-bottom: 20px;
            color: var(--text-primary);
            border-bottom: 2px solid #667eea;
            padding-bottom: 10px;
            transition: color 0.3s ease;
        }
        .try-it-out {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 25px;
            border-radius: 15px;
            margin-bottom: 20px;
        }
        [data-theme="dark"] .try-it-out {
            background: linear-gradient(135deg, #2d2d44 0%, #1a1a2e 100%);
            border: 1px solid #444;
        }
        .try-it-out h2 {
            margin-bottom: 20px;
            font-size: 24px;
        }
        .form-group {
            margin-bottom: 15px;
        }
        label {
            display: block;
            margin-bottom: 5px;
            font-weight: 500;
            color: white;
        }
        input, select, textarea {
            width: 100%;
            padding: 12px;
            border: none;
            border-radius: 8px;
            font-size: 14px;
            font-family: inherit;
        }
        textarea {
            min-height: 100px;
            resize: vertical;
        }

        /* Star rating widget (Try page) */
        .star-row {
            display: flex;
            gap: 6px;
            align-items: center;
            margin-top: 6px;
            user-select: none;
        }
        .star {
            font-size: 22px;
            cursor: pointer;
            line-height: 1;
            filter: drop-shadow(0 1px 1px rgba(0,0,0,0.2));
        }
        .star.filled { color: #ffd54f; }
        .star.empty { color: rgba(255,255,255,0.45); }
        [data-theme="dark"] .star.empty { color: rgba(224,224,224,0.35); }
        .rating-hint {
            font-size: 12px;
            color: rgba(255,255,255,0.85);
            margin-top: 6px;
        }
        button {
            background: white;
            color: #667eea;
            border: none;
            padding: 12px 30px;
            border-radius: 8px;
            font-weight: 600;
            cursor: pointer;
            font-size: 14px;
            transition: transform 0.2s;
        }
        button:hover {
            transform: translateY(-2px);
        }
        .search-box {
            margin-top: 15px;
        }
        .search-box input {
            background: white;
            color: #333;
        }
        .search-container {
            display: flex;
            gap: 10px;
            margin-top: 15px;
        }
        .search-container input {
            flex: 1;
            background: white;
            color: #333;
        }
        .search-button {
            background: white;
            color: #667eea;
            border: none;
            padding: 12px 24px;
            border-radius: 8px;
            font-weight: 600;
            cursor: pointer;
            font-size: 14px;
            transition: transform 0.2s;
            white-space: nowrap;
        }
        .search-button:hover {
            transform: translateY(-2px);
        }
        .stats-grid {
            display: grid;
            grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
            gap: 15px;
            margin-bottom: 20px;
        }
        .stat-card {
            background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
            color: white;
            padding: 20px;
            border-radius: 10px;
            text-align: center;
        }
        .stat-value {
            font-size: 32px;
            font-weight: 700;
            margin-bottom: 5px;
        }
        .stat-label {
            font-size: 14px;
            opacity: 0.9;
        }
        .sentiment-panel {
            background: linear-gradient(135deg, #f093fb 0%, #f5576c 100%);
            color: white;
            padding: 25px;
            border-radius: 15px;
            margin-bottom: 20px;
        }
        [data-theme="dark"] .sentiment-panel {
            background: linear-gradient(135deg, #2d2d44 0%, #1a1a2e 100%);
            border: 1px solid #444;
        }
        .sentiment-gauge {
            display: flex;
            justify-content: space-around;
            margin: 20px 0;
        }
        .gauge-item {
            text-align: center;
        }
        .gauge-value {
            font-size: 36px;
            font-weight: 700;
            margin-bottom: 5px;
        }
        .gauge-label {
            font-size: 14px;
            opacity: 0.9;
        }
        .chart-container {
            position: relative;
            height: 300px;
            margin: 20px 0;
        }
        .filter-chips {
            display: flex;
            flex-wrap: wrap;
            gap: 10px;
            margin-bottom: 20px;
        }
        .chip {
            padding: 8px 16px;
            border-radius: 20px;
            cursor: pointer;
            font-size: 14px;
            transition: all 0.2s;
            border: 2px solid #ddd;
            background: white;
        }
        .chip:hover {
            transform: translateY(-2px);
            box-shadow: 0 4px 8px rgba(0,0,0,0.1);
        }
        .chip.active {
            background: #667eea;
            color: white;
            border-color: #667eea;
        }
        .feedback-list {
            max-height: 600px;
            overflow-y: auto;
            min-height: 100px;
        }
        #resultsCount {
            margin-left: 10px;
            font-weight: normal;
        }
        .feedback-item {
            border: 1px solid var(--border-color);
            border-radius: 10px;
            padding: 15px;
            margin-bottom: 15px;
            transition: all 0.2s;
            background: var(--bg-secondary);
            color: var(--text-primary);
        }
        [data-theme="dark"] .feedback-item {
            background: #252538;
        }
        [data-theme="dark"] .feedback-item p {
            color: var(--text-primary);
        }
        .feedback-item:hover {
            box-shadow: 0 4px 12px rgba(0,0,0,0.1);
            transform: translateY(-2px);
        }
        .feedback-header {
            display: flex;
            justify-content: space-between;
            align-items: start;
            margin-bottom: 10px;
        }
        .feedback-source {
            font-weight: 600;
            color: #667eea;
        }
        .sentiment-badge {
            padding: 4px 12px;
            border-radius: 12px;
            font-size: 12px;
            font-weight: 600;
        }
        .sentiment-positive {
            background: #4caf50;
            color: white;
        }
        .sentiment-negative {
            background: #f44336;
            color: white;
        }
        .sentiment-neutral {
            background: #9e9e9e;
            color: white;
        }
        .urgency-badge {
            padding: 4px 12px;
            border-radius: 12px;
            font-size: 12px;
            font-weight: 600;
            margin-left: 10px;
        }
        .urgency-high {
            background: #f44336;
            color: white;
        }
        .urgency-medium {
            background: #ff9800;
            color: white;
        }
        .urgency-low {
            background: #4caf50;
            color: white;
        }
        .rating-badge {
            display: inline-flex;
            align-items: center;
            gap: 6px;
            margin-left: 10px;
            font-size: 12px;
            font-weight: 700;
            padding: 4px 10px;
            border-radius: 12px;
            border: 1px solid var(--border-color);
            background: rgba(255, 213, 79, 0.12);
        }

        /* ML Controls (dashboard-only) */
        .ml-controls {
            display: flex;
            gap: 10px;
            flex-wrap: wrap;
            align-items: center;
            margin: 10px 0 0 0;
        }
        .ml-controls label {
            margin: 0;
            font-weight: 700;
            color: var(--text-secondary);
        }
        .ml-controls select {
            width: auto;
            min-width: 160px;
            padding: 10px 12px;
            border-radius: 10px;
            border: 1px solid var(--border-color);
            background: var(--bg-secondary);
            color: var(--text-primary);
        }
        [data-theme="dark"] .ml-controls select {
            background: #2d2d44;
            border-color: #444;
        }
        .rating-badge .stars { letter-spacing: 1px; }
        [data-theme="dark"] .rating-badge {
            border-color: #444;
            background: rgba(255, 213, 79, 0.14);
        }
        .themes {
            margin-top: 10px;
        }
        .theme-tag {
            display: inline-block;
            background: #e3f2fd;
            color: #1976d2;
            padding: 4px 10px;
            border-radius: 12px;
            font-size: 12px;
            margin-right: 5px;
            margin-top: 5px;
        }
        .summary {
            color: #666;
            font-size: 14px;
            margin-top: 10px;
            font-style: italic;
        }
        .loading {
            text-align: center;
            padding: 40px;
            color: var(--text-secondary);
        }
        [data-theme="dark"] .stat-card {
            background: linear-gradient(135deg, #2d2d44 0%, #1a1a2e 100%);
        }
        [data-theme="dark"] .chip {
            background: #2d2d44;
            border-color: #444;
            color: var(--text-primary);
        }
        [data-theme="dark"] .chip.active {
            background: #667eea;
            color: white;
        }
        [data-theme="dark"] .search-box input,
        [data-theme="dark"] .search-container input {
            background: #2d2d44;
            color: var(--text-primary);
            border: 1px solid #444;
        }
        [data-theme="dark"] .search-button {
            background: #2d2d44;
            color: var(--text-primary);
            border: 1px solid #444;
        }
        [data-theme="dark"] .search-button:hover {
            background: #3d3d54;
        }
        [data-theme="dark"] input,
        [data-theme="dark"] select,
        [data-theme="dark"] textarea {
            background: #2d2d44;
            color: var(--text-primary);
            border: 1px solid #444;
        }
        [data-theme="dark"] .summary {
            color: var(--text-secondary);
        }
        [data-theme="dark"] .theme-tag {
            background: #1a1a2e;
            color: #8ab4f8;
        }
        
        /* Mobile responsiveness (does NOT change desktop) */
        @media (max-width: 768px) {
            body { padding: 12px; }
            .header {
                padding: 18px;
                flex-direction: row;
                align-items: center;
                gap: 12px;
            }
            .header-content h1 { font-size: 20px; margin-bottom: 6px; }
            .section { padding: 16px; }
            .try-it-out { padding: 16px; }
            .grid-2,
            .grid-2.tight {
                grid-template-columns: 1fr;
                gap: 12px;
            }
            .search-container {
                flex-wrap: wrap;
            }
            .search-container input {
                flex: 1 1 100%;
                width: 100%;
            }
            .search-button {
                flex: 1 1 45%;
                width: auto;
            }
            .chart-container {
                height: 260px;
            }
            .feedback-list {
                max-height: none;
            }
        }
        .success-message {
            background: #4caf50;
            color: white;
            padding: 12px;
            border-radius: 8px;
            margin-top: 10px;
            display: none;
        }
    </style>
</head>
<body>
    <div class="container">
        <div class="header">
            <button class="hamburger" onclick="toggleMenu()" aria-label="Open menu">☰</button>
            <div class="header-content">
                <h1>📊 Feedback Aggregation Dashboard</h1>
                <p class="subtitle">Cloudflare Product Manager Intern Assignment - Analyze and manage product feedback</p>
            </div>
        </div>

        <!-- Side Menu -->
        <div class="side-overlay" id="sideOverlay" onclick="closeMenu()"></div>
        <nav class="side-menu" id="sideMenu" aria-label="Menu">
            <div class="side-menu-header">
                <div class="side-menu-title">Menu</div>
                <button class="side-close" onclick="closeMenu()" aria-label="Close menu">✕</button>
            </div>
            <div class="side-actions">
                <button class="menu-item" type="button" onclick="menuToggleTheme()">
                    <span>🌗 Theme</span>
                    <small id="menuThemeText">Dark Mode</small>
                </button>
                <button class="menu-item" type="button" onclick="menuToggleTryItOut()">
                    <span id="menuTryText">🚀 Try It Out</span>
                    <small id="menuTrySubtext">Test the Prototype</small>
                </button>
            </div>
        </nav>

        <!-- Try It Out Section -->
        <div class="try-it-out" id="trySection">
            <h2>🚀 Try It Out - Test the Prototype</h2>
            <form id="feedbackForm">
                <div class="form-group">
                    <label for="feedbackText">Submit Feedback:</label>
                    <textarea id="feedbackText" placeholder="Enter your feedback here..." required></textarea>
                </div>
                <div class="grid-2 tight">
                    <div class="form-group">
                        <label for="source">Source:</label>
                        <select id="source" required>
                            <option value="Manual">Manual</option>
                            <option value="Support Ticket">Support Ticket</option>
                            <option value="Discord">Discord</option>
                            <option value="GitHub Issue">GitHub Issue</option>
                            <option value="Email">Email</option>
                            <option value="Twitter">Twitter</option>
                            <option value="Forum">Forum</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Star Rating (1–5):</label>
                        <div class="star-row" id="starRow" aria-label="Star rating">
                            <span class="star empty" data-star="1">★</span>
                            <span class="star empty" data-star="2">★</span>
                            <span class="star empty" data-star="3">★</span>
                            <span class="star empty" data-star="4">★</span>
                            <span class="star empty" data-star="5">★</span>
                        </div>
                        <div class="rating-hint">Optional: if you don’t pick stars, we’ll predict a rating from the text.</div>
                    </div>
                </div>
                <button type="submit">Submit Feedback</button>
                <div class="success-message" id="successMessage">Feedback submitted successfully!</div>
            </form>
            <div class="search-box">
                <label for="searchInput">🔍 Search Feedback:</label>
                <div class="search-container">
                    <input type="text" id="searchInput" placeholder="Search by text, themes, or sentiment...">
                    <button type="button" class="search-button" onclick="handleSearchClick()">Search</button>
                    <button type="button" class="search-button" onclick="handleClearSearch()" style="background: #f44336; color: white;">Clear</button>
                </div>
            </div>
        </div>

        <!-- Sentiment Analysis Panel -->
        <div class="sentiment-panel" id="sentimentSection">
            <h2 class="section-title" style="border-color: white; color: white;">📈 Sentiment Analysis</h2>
            <div class="sentiment-gauge" id="sentimentGauge">
                <div class="gauge-item">
                    <div class="gauge-value" id="positiveCount">0</div>
                    <div class="gauge-label">Positive</div>
                </div>
                <div class="gauge-item">
                    <div class="gauge-value" id="neutralCount">0</div>
                    <div class="gauge-label">Neutral</div>
                </div>
                <div class="gauge-item">
                    <div class="gauge-value" id="negativeCount">0</div>
                    <div class="gauge-label">Negative</div>
                </div>
            </div>
            <div class="chart-container">
                <canvas id="sentimentChart"></canvas>
            </div>
        </div>

        <!-- Statistics -->
        <div class="section" id="statsSection">
            <h2 class="section-title">📊 Statistics Overview</h2>
            <div class="stats-grid" id="statsGrid"></div>
        </div>

        <!-- Charts -->
        <div class="section" id="chartsSection">
            <h2 class="section-title">📈 Interactive Charts (Click to Filter)</h2>
            <div class="grid-2">
                <div class="chart-container">
                    <canvas id="sourceChart"></canvas>
                </div>
                <div class="chart-container">
                    <canvas id="urgencyChart"></canvas>
                </div>
            </div>
        </div>

        <!-- Quick Filter Chips -->
        <div class="section" id="filtersSection">
            <h2 class="section-title">🔍 Quick Filters</h2>
            <div class="filter-chips" id="filterChips"></div>
        </div>

        <!-- Feedback List -->
        <div class="section" id="feedbackSection">
            <h2 class="section-title">💬 Feedback List <span id="resultsCount" style="font-size: 14px; color: #666; font-weight: normal;"></span></h2>
            <div class="ml-controls" id="mlControls">
                <label for="sortSelect">Sort</label>
                <select id="sortSelect">
                    <option value="smart">Smart priority (ML)</option>
                    <option value="recent">Most recent</option>
                    <option value="stars_desc">Highest rated</option>
                    <option value="stars_asc">Lowest rated</option>
                </select>
                <label for="minStarsSelect">Min rating</label>
                <select id="minStarsSelect">
                    <option value="">Any</option>
                    <option value="5">5★ only</option>
                    <option value="4">4★ and up</option>
                    <option value="3">3★ and up</option>
                    <option value="2">2★ and up</option>
                    <option value="1">1★ and up</option>
                </select>
            </div>
            <div class="feedback-list" id="feedbackList">
                <div class="loading">Loading feedback...</div>
            </div>
        </div>
    </div>

    <script>
        // Global state
        let allFeedback = [];
        // Keep filters isolated per "page" so Try and Dashboard don't affect each other
        let dashboardFilters = {};
        let tryFilters = {};
        let currentFilters = dashboardFilters; // points to the active page's filters
        let activePage = (window.location.hash === '#try') ? 'try' : 'dashboard';
        // Prevent auto-jumping to the feedback list on page load/switch
        // Only scroll to results after an explicit user action (search/filter).
        let shouldScrollToResults = false;
        // Star selection state must be initialized before applyPageFromHash() runs
        // (it calls clearSelectedStars()).
        let selectedStars = null;
        let charts = {};
        let globalStatsCache = null;
        let latestStats = null;
        let chartStatsCache = {
            withoutUrgency: null,
            withoutSentiment: null,
        };

        function initApp() {
            loadThemePreference();
            // Fetch a global stats snapshot so the Source bar chart can keep all labels visible
            loadGlobalStats();
            applyPageFromHash();
            setupEventListeners();
            initializeChartsWhenReady();
        }

        function initializeChartsWhenReady() {
            // Chart.js is loaded from CDN; if it’s slow/blocked, don’t block feedback loading.
            if (typeof Chart === 'undefined') {
                setTimeout(initializeChartsWhenReady, 120);
                return;
            }
            initializeCharts();
            if (latestStats) {
                try { updateCharts(latestStats); } catch {}
            }
        }

        // Initialize immediately (script is at end of body, DOM is ready here)
        initApp();

        // Simple client-side "pages" using hash routing: #try shows only Try It Out + results
        window.addEventListener('hashchange', applyPageFromHash);
        function applyPageFromHash() {
            const isTry = window.location.hash === '#try';
            activePage = isTry ? 'try' : 'dashboard';

            // Reset ALL filters when switching pages (both directions)
            dashboardFilters = {};
            tryFilters = {};
            currentFilters = isTry ? tryFilters : dashboardFilters;

            // Clear search box
            const searchInput = document.getElementById('searchInput');
            if (searchInput) searchInput.value = '';

            // Clear chip UI state
            document.querySelectorAll('.chip').forEach(chip => chip.classList.remove('active'));
            // Clear star selection when switching pages
            clearSelectedStars();

            // Hide ML controls on Try page (keep Try simple)
            const mlControls = document.getElementById('mlControls');
            if (mlControls) mlControls.style.display = isTry ? 'none' : 'flex';

            // Reset dashboard ML controls values when switching pages (since filters reset)
            const sortSelect = document.getElementById('sortSelect');
            const minStarsSelect = document.getElementById('minStarsSelect');
            if (sortSelect) sortSelect.value = 'smart';
            if (minStarsSelect) minStarsSelect.value = '';

            const trySection = document.getElementById('trySection');
            const sentiment = document.getElementById('sentimentSection');
            const stats = document.getElementById('statsSection');
            const charts = document.getElementById('chartsSection');
            const filters = document.getElementById('filtersSection');
            const feedback = document.getElementById('feedbackSection');

            // On Try page: show Try section + feedback list; hide the rest.
            // On main dashboard: hide Try section; show the rest (including feedback list).
            if (trySection) trySection.style.display = isTry ? 'block' : 'none';
            if (feedback) feedback.style.display = 'block';
            if (sentiment) sentiment.style.display = isTry ? 'none' : 'block';
            if (stats) stats.style.display = isTry ? 'none' : 'block';
            if (charts) charts.style.display = isTry ? 'none' : 'block';
            if (filters) filters.style.display = isTry ? 'none' : 'block';

            // Update menu label
            const menuTryText = document.getElementById('menuTryText');
            const menuTrySub = document.getElementById('menuTrySubtext');
            if (menuTryText && menuTrySub) {
                if (isTry) {
                    menuTryText.textContent = '⬅️ Back to Dashboard';
                    menuTrySub.textContent = 'Main View';
                } else {
                    menuTryText.textContent = '🚀 Try It Out';
                    menuTrySub.textContent = 'Test the Prototype';
                }
            }

            // Load data for the current page state
            shouldScrollToResults = false; // never auto-scroll on page open/switch
            loadFeedback();
            loadStats();
        }

        function syncChipsFromDashboardFilters() {
            document.querySelectorAll('.chip').forEach(chip => {
                const t = chip.dataset.type;
                const v = chip.dataset.value;
                chip.classList.toggle('active', dashboardFilters[t] === v);
            });
        }

        async function loadGlobalStats() {
            try {
                const response = await fetch('/api/stats');
                if (!response.ok) return;
                globalStatsCache = await response.json();
            } catch (e) {
                // non-fatal
                console.warn('Could not load global stats cache', e);
            }
        }
        
        // Theme management
        function loadThemePreference() {
            const savedTheme = localStorage.getItem('theme') || 'light';
            document.documentElement.setAttribute('data-theme', savedTheme);
            updateThemeButton(savedTheme);
        }
        
        function toggleTheme() {
            const currentTheme = document.documentElement.getAttribute('data-theme');
            const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
            document.documentElement.setAttribute('data-theme', newTheme);
            localStorage.setItem('theme', newTheme);
            updateThemeButton(newTheme);
        }
        
        function updateThemeButton(theme) {
            const icon = document.getElementById('themeIcon');
            const text = document.getElementById('themeText');
            if (icon && text) {
                icon.textContent = theme === 'dark' ? '☀️' : '🌙';
                text.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
            }
            const menuThemeText = document.getElementById('menuThemeText');
            if (menuThemeText) {
                menuThemeText.textContent = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
            }
        }

        // Setup event listeners
        function setupEventListeners() {
            document.getElementById('feedbackForm').addEventListener('submit', handleSubmit);
            document.getElementById('searchInput').addEventListener('keypress', function(e) {
                if (e.key === 'Enter') {
                    handleSearchClick();
                }
            });

            // Star rating interactions (Try page)
            const starRow = document.getElementById('starRow');
            if (starRow) {
                starRow.addEventListener('click', (e) => {
                    const el = e.target;
                    if (!el || !el.dataset || !el.dataset.star) return;
                    const val = parseInt(el.dataset.star, 10);
                    setSelectedStars(val);
                });
            }

            // Dashboard ML sorting controls
            const sortSelect = document.getElementById('sortSelect');
            const minStarsSelect = document.getElementById('minStarsSelect');
            if (sortSelect) {
                sortSelect.addEventListener('change', () => {
                    currentFilters.sort = sortSelect.value || 'recent';
                    loadFeedback();
                    loadStats();
                });
            }
            if (minStarsSelect) {
                minStarsSelect.addEventListener('change', () => {
                    const v = minStarsSelect.value;
                    if (!v) delete currentFilters.star_min;
                    else currentFilters.star_min = v;
                    loadFeedback();
                    loadStats();
                });
            }
        }

        function setSelectedStars(val) {
            selectedStars = val;
            const stars = document.querySelectorAll('#starRow .star');
            stars.forEach(s => {
                const n = parseInt(s.dataset.star, 10);
                if (n <= val) {
                    s.classList.add('filled');
                    s.classList.remove('empty');
                } else {
                    s.classList.remove('filled');
                    s.classList.add('empty');
                }
            });
        }
        function clearSelectedStars() {
            selectedStars = null;
            const stars = document.querySelectorAll('#starRow .star');
            stars.forEach(s => {
                s.classList.remove('filled');
                s.classList.add('empty');
            });
        }
        
        // Handle search button click
        function handleSearchClick() {
            const searchValue = document.getElementById('searchInput').value.trim();
            if (searchValue === '') {
                // Clear search filter if empty
                delete currentFilters.search;
            } else {
                currentFilters.search = searchValue;
            }
            console.log('Searching for:', searchValue);
            console.log('Current filters:', currentFilters);
            shouldScrollToResults = true; // explicit action
            loadFeedback();
        }
        
        // Handle clear search
        function handleClearSearch() {
            document.getElementById('searchInput').value = '';
            delete currentFilters.search;
            console.log('Cleared search');
            shouldScrollToResults = false;
            loadFeedback();
        }

        // Handle form submission
        async function handleSubmit(e) {
            e.preventDefault();
            const formData = {
                feedback_text: document.getElementById('feedbackText').value,
                source: document.getElementById('source').value,
                star_rating: selectedStars, // optional; server predicts if missing
            };

            try {
                const response = await fetch('/api/feedback', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(formData),
                });

                if (response.ok) {
                    document.getElementById('successMessage').style.display = 'block';
                    document.getElementById('feedbackForm').reset();
                    clearSelectedStars();
                    setTimeout(() => {
                        document.getElementById('successMessage').style.display = 'none';
                    }, 3000);
                    loadFeedback();
                    loadStats();
                }
            } catch (error) {
                console.error('Error submitting feedback:', error);
            }
        }

        // Search is manual-only (click Search or press Enter). No auto-search on typing.

        // Load feedback
        async function loadFeedback() {
            try {
                // Show loading state
                const container = document.getElementById('feedbackList');
                if (currentFilters.search) {
                    container.innerHTML = '<div class="loading">Searching...</div>';
                } else {
                    container.innerHTML = '<div class="loading">Loading feedback...</div>';
                }
                
                // Build query params, only including non-empty filters
                const params = new URLSearchParams();
                if (currentFilters.source) params.append('source', currentFilters.source);
                if (currentFilters.sentiment) params.append('sentiment', currentFilters.sentiment);
                if (currentFilters.urgency) params.append('urgency', currentFilters.urgency);
                if (currentFilters.search) params.append('search', currentFilters.search);
                if (currentFilters.star_min) params.append('star_min', currentFilters.star_min);
                if (currentFilters.sort) params.append('sort', currentFilters.sort);
                
                const url = \`/api/feedback?\${params.toString()}\`;
                console.log('Fetching from:', url);
                
                const response = await fetch(url);
                if (!response.ok) {
                    throw new Error(\`HTTP error! status: \${response.status}\`);
                }
                
                const data = await response.json();
                console.log('Received data:', data.length, 'items');
                allFeedback = data;
                renderFeedback(data);
                // Keep charts + stats in sync with active filters
                loadStats();
            } catch (error) {
                console.error('Error loading feedback:', error);
                const container = document.getElementById('feedbackList');
                container.innerHTML = \`<div class="loading" style="color: red;">Error: \${error.message}</div>\`;
            }
        }

        // Render feedback list
        function renderFeedback(feedback) {
            const container = document.getElementById('feedbackList');
            console.log('renderFeedback called with:', feedback);
            console.log('Container element:', container);
            
            if (!container) {
                console.error('feedbackList container not found!');
                return;
            }
            
            if (!feedback || feedback.length === 0) {
                const searchTerm = currentFilters.search || '';
                const message = searchTerm 
                    ? \`No feedback found matching "\${searchTerm}". Try a different search term.\`
                    : 'No feedback found';
                container.innerHTML = \`<div class="loading">\${message}</div>\`;
                return;
            }
            
            console.log('Rendering', feedback.length, 'feedback items');
            console.log('First item:', feedback[0]);

            try {
                // Update results count
                const resultsCountEl = document.getElementById('resultsCount');
                if (resultsCountEl) {
                    const searchTerm = currentFilters.search || '';
                    if (searchTerm) {
                        resultsCountEl.textContent = \`(\${feedback.length} result\${feedback.length !== 1 ? 's' : ''} found for "\${searchTerm}")\`;
                    } else {
                        resultsCountEl.textContent = \`(\${feedback.length} total)\`;
                    }
                }
                
                const html = feedback.map((item, index) => {
                    console.log(\`Rendering item \${index}:\`, item);
                    return \`
                    <div class="feedback-item">
                        <div class="feedback-header">
                            <div>
                                <span class="feedback-source">\${item.source || 'Unknown'}</span>
                                <span class="sentiment-badge sentiment-\${(item.sentiment || 'Neutral').toLowerCase()}">\${item.sentiment || 'Neutral'}</span>
                                <span class="urgency-badge urgency-\${(item.urgency || 'Medium').toLowerCase()}">\${item.urgency || 'Medium'}</span>
                                <span class="rating-badge">
                                    <span class="stars">\${renderStars(item.star_rating)}</span>
                                    <span>\${item.star_rating ? (item.star_rating + '/5') : ''}\${item.star_predicted ? ' (AI)' : ''}</span>
                                </span>
                            </div>
                            <small style="color: #999;">\${item.timestamp ? new Date(item.timestamp).toLocaleDateString() : 'No date'}</small>
                        </div>
                        <p>\${item.feedback_text || 'No text'}</p>
                        \${item.themes ? \`<div class="themes">\${formatThemeTags(item.themes).map(t => \`<span class="theme-tag">\${t}</span>\`).join('')}</div>\` : ''}
                        \${item.summary ? \`<div class="summary">📝 \${item.summary}</div>\` : ''}
                    </div>
                \`;
                }).join('');
                
                console.log('Generated HTML length:', html.length);
                container.innerHTML = html;
                console.log('HTML inserted into container');
                
                // Verify it was inserted and scroll into view
                const items = container.querySelectorAll('.feedback-item');
                console.log('Items in DOM:', items.length);
                
                if (items.length > 0 && shouldScrollToResults) {
                    // Scroll only after user explicitly searched/filtered
                    container.scrollIntoView({ behavior: 'smooth', block: 'start' });
                    shouldScrollToResults = false;
                }
            } catch (error) {
                console.error('Error rendering feedback:', error);
                container.innerHTML = \`<div class="loading" style="color: red;">Rendering error: \${error.message}</div>\`;
            }
        }

        function renderStars(starRating) {
            const n = parseInt(starRating, 10);
            if (!n || n < 1) return '☆☆☆☆☆';
            return '★'.repeat(n) + '☆'.repeat(5 - n);
        }

        function formatThemeTags(themesStr) {
            if (!themesStr) return [];

            // IMPORTANT: avoid embedding backslash-escapes (like backslash+n) inside this HTML template string,
            // because they can turn into real newlines in the output and break JS parsing.
            const raw = String(themesStr)
                .split(',')
                .flatMap(s => String(s).split('\\n'))
                .map(s => String(s).trim())
                .filter(Boolean);

            const out = [];
            const seen = new Set();

            for (let t of raw) {
                const lower = t.toLowerCase();

                // Remove / ignore verbose “Here are the key themes...” junk from old stored values
                if (lower.startsWith('here are')) {
                    if (t.includes(':')) t = t.split(':').slice(-1)[0].trim();
                    else continue;
                }

                // Strip leading labels (non-regex)
                const l2 = t.toLowerCase();
                if (l2.startsWith('themes:')) t = t.slice(7).trim();
                if (l2.startsWith('topics:')) t = t.slice(7).trim();
                if (l2.startsWith('keywords:')) t = t.slice(9).trim();

                // Strip simple bullet prefix
                const first = t[0];
                if (first === '-' || first === '•' || first === '*') t = t.slice(1).trim();

                // Normalize whitespace without regex
                t = t.replaceAll('\\r', ' ').replaceAll('\\n', ' ').replaceAll('\\t', ' ').trim();
                while (t.includes('  ')) t = t.replaceAll('  ', ' ');

                // Force 1–2 words per tag
                const words = t.split(' ').filter(Boolean);
                if (words.length > 2) t = words.slice(0, 2).join(' ');

                // Hard truncate
                if (t.length > 14) t = t.slice(0, 14).trim();

                const key = t.toLowerCase();
                if (!t || seen.has(key)) continue;
                seen.add(key);
                out.push(t);
                if (out.length >= 4) break;
            }
            return out;
        }

        // Load statistics
        async function loadStats() {
            try {
                // Fetch stats with the same active filters so charts update when filtering
                const params = new URLSearchParams();
                if (currentFilters.source) params.append('source', currentFilters.source);
                if (currentFilters.sentiment) params.append('sentiment', currentFilters.sentiment);
                if (currentFilters.urgency) params.append('urgency', currentFilters.urgency);
                if (currentFilters.search) params.append('search', currentFilters.search);
                if (currentFilters.star_min) params.append('star_min', currentFilters.star_min);

                // For pie/doughnut charts: keep their values stable when *that same dimension* is selected.
                // Example: if Urgency is selected, we still want the urgency pie to show distribution (excluding the urgency filter),
                // and only highlight the selected slice.
                const paramsWithoutUrgency = new URLSearchParams();
                if (currentFilters.source) paramsWithoutUrgency.append('source', currentFilters.source);
                if (currentFilters.sentiment) paramsWithoutUrgency.append('sentiment', currentFilters.sentiment);
                if (currentFilters.search) paramsWithoutUrgency.append('search', currentFilters.search);
                if (currentFilters.star_min) paramsWithoutUrgency.append('star_min', currentFilters.star_min);

                const paramsWithoutSentiment = new URLSearchParams();
                if (currentFilters.source) paramsWithoutSentiment.append('source', currentFilters.source);
                if (currentFilters.urgency) paramsWithoutSentiment.append('urgency', currentFilters.urgency);
                if (currentFilters.search) paramsWithoutSentiment.append('search', currentFilters.search);
                if (currentFilters.star_min) paramsWithoutSentiment.append('star_min', currentFilters.star_min);

                const baseUrl = '/api/stats?' + params.toString();
                const urlNoUrgency = '/api/stats?' + paramsWithoutUrgency.toString();
                const urlNoSentiment = '/api/stats?' + paramsWithoutSentiment.toString();

                const [baseResp, noUrgencyResp, noSentimentResp] = await Promise.all([
                    fetch(baseUrl),
                    fetch(urlNoUrgency),
                    fetch(urlNoSentiment),
                ]);

                const stats = await baseResp.json();
                chartStatsCache.withoutUrgency = await noUrgencyResp.json();
                chartStatsCache.withoutSentiment = await noSentimentResp.json();
                // If we're looking at unfiltered stats, refresh the global cache
                if (!currentFilters.source && !currentFilters.sentiment && !currentFilters.urgency && !currentFilters.search) {
                    globalStatsCache = stats;
                } else if (!globalStatsCache) {
                    // Ensure we have a global cache for stable Source chart labels
                    loadGlobalStats();
                }
                renderStats(stats);
                updateSentimentGauge(stats);
                latestStats = stats;
                if (charts && charts.sentiment && charts.source && charts.urgency) {
                    updateCharts(stats);
                }
            } catch (error) {
                console.error('Error loading stats:', error);
            }
        }

        // Render statistics
        function renderStats(stats) {
            const container = document.getElementById('statsGrid');
            container.innerHTML = \`
                <div class="stat-card">
                    <div class="stat-value">\${stats.total}</div>
                    <div class="stat-label">Total Feedback</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value">\${stats.bySentiment.Positive || 0}</div>
                    <div class="stat-label">Positive</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value">\${stats.bySentiment.Negative || 0}</div>
                    <div class="stat-label">Negative</div>
                </div>
                <div class="stat-card">
                    <div class="stat-value">\${stats.bySentiment.Neutral || 0}</div>
                    <div class="stat-label">Neutral</div>
                </div>
            \`;
        }

        // Update sentiment gauge
        function updateSentimentGauge(stats) {
            document.getElementById('positiveCount').textContent = stats.bySentiment.Positive || 0;
            document.getElementById('neutralCount').textContent = stats.bySentiment.Neutral || 0;
            document.getElementById('negativeCount').textContent = stats.bySentiment.Negative || 0;
        }

        // Initialize charts
        function initializeCharts() {
            // Sentiment chart
            const sentimentCtx = document.getElementById('sentimentChart').getContext('2d');
            charts.sentiment = new Chart(sentimentCtx, {
                type: 'doughnut',
                data: {
                    // Order matters for where slices end up around the ring.
                    // This order makes Positive appear on the LEFT and Negative on the RIGHT (with default rotation).
                    labels: ['Negative', 'Neutral', 'Positive'],
                    datasets: [{
                        data: [0, 0, 0],
                        backgroundColor: ['#f44336', '#9e9e9e', '#4caf50'],
                    }],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    onClick: (e, elements) => {
                        if (elements.length > 0) {
                            const index = elements[0].index;
                            const labels = ['Negative', 'Neutral', 'Positive'];
                            toggleFilter('sentiment', labels[index]);
                        }
                    },
                },
            });

            // Source chart
            const sourceCtx = document.getElementById('sourceChart').getContext('2d');
            charts.source = new Chart(sourceCtx, {
                type: 'bar',
                data: {
                    labels: [],
                    datasets: [{
                        label: 'Feedback by Source',
                        data: [],
                        backgroundColor: '#667eea',
                    }],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    onClick: (e, elements) => {
                        if (elements.length > 0) {
                            const index = elements[0].index;
                            const label = charts.source.data.labels[index];
                            toggleFilter('source', label);
                        }
                    },
                },
            });

            // Urgency chart
            const urgencyCtx = document.getElementById('urgencyChart').getContext('2d');
            charts.urgency = new Chart(urgencyCtx, {
                type: 'pie',
                data: {
                    labels: ['High', 'Medium', 'Low'],
                    datasets: [{
                        data: [0, 0, 0],
                        backgroundColor: ['#f44336', '#ff9800', '#4caf50'],
                    }],
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    onClick: (e, elements) => {
                        if (elements.length > 0) {
                            const index = elements[0].index;
                            const labels = ['High', 'Medium', 'Low'];
                            toggleFilter('urgency', labels[index]);
                        }
                    },
                },
            });

            // Initialize filter chips
            initializeFilterChips();
        }

        // Initialize filter chips
        function initializeFilterChips() {
            const chips = [
                { type: 'urgency', value: 'High', label: '🔴 Urgent' },
                { type: 'urgency', value: 'Medium', label: '🟡 Medium' },
                { type: 'urgency', value: 'Low', label: '🟢 Low' },
                { type: 'sentiment', value: 'Positive', label: '✅ Positive' },
                { type: 'sentiment', value: 'Negative', label: '❌ Negative' },
                { type: 'sentiment', value: 'Neutral', label: '💬 Neutral' },
                { type: 'source', value: 'Email', label: '📧 Email' },
                { type: 'source', value: 'Discord', label: '💬 Discord' },
                { type: 'source', value: 'GitHub Issue', label: '🐙 GitHub' },
            ];

            const container = document.getElementById('filterChips');
            container.innerHTML = chips.map(chip => \`
                <div class="chip" data-type="\${chip.type}" data-value="\${chip.value}" onclick="toggleFilter('\${chip.type}', '\${chip.value}')">
                    \${chip.label}
                </div>
            \`).join('');
        }

        // Toggle filter
        function toggleFilter(type, value) {
            // Filters on charts/chips should only apply to the main dashboard page
            if (activePage !== 'dashboard') return;

            if (currentFilters[type] === value) {
                delete currentFilters[type];
            } else {
                currentFilters[type] = value;
            }

            // Persist dashboard filters
            dashboardFilters = { ...currentFilters };
            currentFilters = dashboardFilters;

            // Update chip states
            document.querySelectorAll('.chip').forEach(chip => {
                if (chip.dataset.type === type && chip.dataset.value === value) {
                    chip.classList.toggle('active');
                } else if (chip.dataset.type === type) {
                    chip.classList.remove('active');
                }
            });

            shouldScrollToResults = true; // explicit action
            loadFeedback();
        }

        // Update charts
        function updateCharts(stats) {
            const activeSentiment = currentFilters.sentiment || null;
            const activeUrgency = currentFilters.urgency || null;
            const activeSource = currentFilters.source || null;

            const statsForSentimentChart = chartStatsCache.withoutSentiment || stats;
            const statsForUrgencyChart = chartStatsCache.withoutUrgency || stats;

            // Update sentiment chart
            const sentimentBaseColors = ['#f44336', '#9e9e9e', '#4caf50']; // Negative, Neutral, Positive
            charts.sentiment.data.datasets[0].data = [
                statsForSentimentChart.bySentiment.Negative || 0,
                statsForSentimentChart.bySentiment.Neutral || 0,
                statsForSentimentChart.bySentiment.Positive || 0,
            ];
            // Highlight active sentiment slice
            const sentimentLabels = ['Negative', 'Neutral', 'Positive'];
            const sentimentOffsets = sentimentLabels.map(l => (activeSentiment === l ? 18 : 0));
            charts.sentiment.data.datasets[0].offset = sentimentOffsets;
            charts.sentiment.data.datasets[0].hoverOffset = 10;
            charts.sentiment.data.datasets[0].borderColor = sentimentLabels.map(l =>
                activeSentiment === l ? '#ffd54f' : 'rgba(0,0,0,0)'
            );
            charts.sentiment.data.datasets[0].borderWidth = sentimentLabels.map(l =>
                activeSentiment === l ? 5 : 0
            );
            charts.sentiment.data.datasets[0].backgroundColor = sentimentLabels.map((l, i) => {
                if (!activeSentiment) return sentimentBaseColors[i];
                return activeSentiment === l ? sentimentBaseColors[i] : 'rgba(160,160,160,0.35)';
            });
            charts.sentiment.update();

            // Update source chart
            // Always keep ALL source labels + counts visible (use GLOBAL counts),
            // and only highlight the selected bar with a darker shade.
            const globalBySource = (globalStatsCache && globalStatsCache.bySource) ? globalStatsCache.bySource : null;
            const sources = globalBySource ? Object.keys(globalBySource) : Object.keys(stats.bySource || {});
            charts.source.data.labels = sources;
            charts.source.data.datasets[0].data = sources.map(s => {
                if (globalBySource) return globalBySource[s] || 0;
                return (stats.bySource && stats.bySource[s]) ? stats.bySource[s] : 0;
            });
            // Highlight active source bar (very distinct): deep dark fill + bright outline
            charts.source.data.datasets[0].backgroundColor = sources.map(s =>
                activeSource === s ? '#111827' : '#667eea'
            );
            charts.source.data.datasets[0].borderColor = sources.map(s =>
                activeSource === s ? '#ffd54f' : 'transparent'
            );
            charts.source.data.datasets[0].borderWidth = sources.map(s =>
                activeSource === s ? 3 : 0
            );
            charts.source.update();

            // Update urgency chart
            const urgencyBaseColors = ['#f44336', '#ff9800', '#4caf50']; // High, Medium, Low
            charts.urgency.data.datasets[0].data = [
                statsForUrgencyChart.byUrgency.High || 0,
                statsForUrgencyChart.byUrgency.Medium || 0,
                statsForUrgencyChart.byUrgency.Low || 0,
            ];
            // Highlight active urgency slice
            const urgencyLabels = ['High', 'Medium', 'Low'];
            const urgencyOffsets = urgencyLabels.map(l => (activeUrgency === l ? 18 : 0));
            charts.urgency.data.datasets[0].offset = urgencyOffsets;
            charts.urgency.data.datasets[0].hoverOffset = 10;
            charts.urgency.data.datasets[0].borderColor = urgencyLabels.map(l =>
                activeUrgency === l ? '#ffd54f' : 'rgba(0,0,0,0)'
            );
            charts.urgency.data.datasets[0].borderWidth = urgencyLabels.map(l =>
                activeUrgency === l ? 5 : 0
            );
            charts.urgency.data.datasets[0].backgroundColor = urgencyLabels.map((l, i) => {
                if (!activeUrgency) return urgencyBaseColors[i];
                return activeUrgency === l ? urgencyBaseColors[i] : 'rgba(160,160,160,0.35)';
            });
            charts.urgency.update();
        }

        // Make functions available globally
        window.toggleFilter = toggleFilter;
        window.handleSearchClick = handleSearchClick;
        window.handleClearSearch = handleClearSearch;
        window.toggleTheme = toggleTheme;

        // Menu controls
        function toggleMenu() {
            const menu = document.getElementById('sideMenu');
            const overlay = document.getElementById('sideOverlay');
            if (!menu || !overlay) return;
            const isOpen = menu.classList.contains('open');
            if (isOpen) {
                menu.classList.remove('open');
                overlay.classList.remove('open');
            } else {
                menu.classList.add('open');
                overlay.classList.add('open');
            }
        }
        function closeMenu() {
            const menu = document.getElementById('sideMenu');
            const overlay = document.getElementById('sideOverlay');
            if (!menu || !overlay) return;
            menu.classList.remove('open');
            overlay.classList.remove('open');
        }
        function menuToggleTheme() {
            toggleTheme();
            closeMenu();
        }
        function menuToggleTryItOut() {
            const isTry = window.location.hash === '#try';
            window.location.hash = isTry ? '' : '#try';
            closeMenu();
            // On navigation, scroll to top for clarity
            window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        window.toggleMenu = toggleMenu;
        window.closeMenu = closeMenu;
        window.menuToggleTheme = menuToggleTheme;
        window.menuToggleTryItOut = menuToggleTryItOut;
    </script>
</body>
</html>`;
}
