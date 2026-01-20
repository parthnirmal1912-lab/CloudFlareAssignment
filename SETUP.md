# Setup Guide - Feedback Dashboard

## Quick Setup (Automated)

I've created all the code files. Now we need to:

1. **Install Node.js** (if not already installed)
2. **Authenticate with Cloudflare**
3. **Create D1 Database**
4. **Deploy the Worker**

## Step-by-Step Instructions

### Step 1: Install Node.js

```bash
# If Node.js is not installed, install it via nvm:
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
nvm install 18
nvm use 18
```

### Step 2: Install Dependencies

```bash
cd feedback-dashboard
npm install
```

### Step 3: Authenticate with Cloudflare

You have two options:

**Option A: Browser Login (Recommended)**
```bash
npx wrangler login
```
This will open a browser for you to log in with your Cloudflare credentials.

**Option B: Use API Token**
1. Go to https://dash.cloudflare.com/profile/api-tokens
2. Create a token with permissions:
   - Workers:Edit
   - D1:Edit
   - AI:Read
3. Set it as environment variable:
```bash
export CLOUDFLARE_API_TOKEN="your-token-here"
```

### Step 4: Create D1 Database

```bash
npx wrangler d1 create feedback-db
```

Copy the `database_id` from the output and update `wrangler.toml`:
```toml
[[d1_databases]]
binding = "DB"
database_name = "feedback-db"
database_id = "YOUR_DATABASE_ID_HERE"
```

### Step 5: Run Migrations

```bash
npx wrangler d1 migrations apply feedback-db
```

### Step 6: Seed Mock Data

Create a file `seed.sql` with the SQL inserts (generated from mock_feedback_data.json), then:

```bash
npx wrangler d1 execute feedback-db --file=seed.sql
```

### Step 7: Deploy

```bash
npm run deploy
```

Your dashboard will be available at: `https://feedback-dashboard.YOUR_SUBDOMAIN.workers.dev`

## What's Already Created

✅ Complete Worker code with all features
✅ Database schema/migrations
✅ Mock data (50 entries)
✅ Dashboard HTML with interactive features
✅ API endpoints
✅ Sentiment analysis integration
✅ Chart.js integration

## Next Steps

Once deployed, you can:
1. Access the dashboard
2. Submit feedback manually
3. Search and filter feedback
4. View sentiment analysis
5. Use interactive charts

## Troubleshooting

- **Authentication issues**: Make sure 2FA is disabled or use API token
- **Database errors**: Check database_id in wrangler.toml
- **AI errors**: Ensure Workers AI is enabled in your account
