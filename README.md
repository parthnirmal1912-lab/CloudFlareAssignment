# Feedback Aggregation Dashboard

Cloudflare Product Manager Intern Assignment - A prototype dashboard for aggregating and analyzing product feedback.

## Features

- ✅ **Interactive Dashboard** - Visual feedback overview with charts and statistics
- ✅ **Manual Feedback Submission** - Submit feedback directly from the dashboard
- ✅ **Real-time Search** - Search across feedback text, themes, and sentiment
- ✅ **Interactive Charts** - Click chart segments to filter feedback
- ✅ **Quick Filter Chips** - One-click filtering by sentiment, urgency, and source
- ✅ **Sentiment Analysis** - AI-powered sentiment analysis using Workers AI
- ✅ **Theme Extraction** - Automatic theme extraction from feedback
- ✅ **Automated Workflow** - Receive → Analyze → Send to Slack/Discord

## Cloudflare Products Used

1. **Workers** - Main application server
2. **Workers AI** - Sentiment analysis and theme extraction
3. **D1 Database** - Store feedback and analysis results
4. **Workflows** - Automated feedback processing pipeline

## Setup Instructions

### Prerequisites

- Node.js 18+ installed
- Cloudflare account
- Wrangler CLI installed (`npm install -g wrangler`)

### Installation

1. Install dependencies:
```bash
npm install
```

2. Authenticate with Cloudflare:
```bash
wrangler login
```

3. Create D1 database:
```bash
wrangler d1 create feedback-db
```

4. Update `wrangler.toml` with the database ID from step 3.

5. Run migrations:
```bash
npm run migrate
```

6. Seed mock data:
```bash
node scripts/seed.js
```

7. Deploy:
```bash
npm run deploy
```

## Project Structure

```
feedback-dashboard/
├── src/
│   └── index.js          # Main Worker code
├── migrations/
│   └── 0001_create_feedback_table.sql
├── scripts/
│   └── seed.js           # Mock data seeding script
├── package.json
├── wrangler.toml
└── README.md
```

## API Endpoints

- `GET /api/feedback` - Get all feedback (supports query params: source, sentiment, urgency, search)
- `POST /api/feedback` - Add new feedback
- `GET /api/stats` - Get statistics

## Architecture

```
User submits feedback → Workers API →
  ├─→ D1 (Store feedback)
  ├─→ Workers AI (Analyze sentiment/themes)
  ├─→ D1 (Store analysis results)
  ├─→ Workflows (Send to Slack/Discord)
  └─→ Dashboard updates
```

## Mock Data

The project includes 50 pre-built mock feedback entries covering:
- Multiple sources (Support, Discord, GitHub, Email, Twitter, Forum)
- Various sentiments (Positive, Negative, Neutral)
- Different urgency levels (High, Medium, Low)
- Realistic scenarios and themes
