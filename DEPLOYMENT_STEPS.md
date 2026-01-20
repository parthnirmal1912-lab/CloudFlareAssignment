# 🚀 Step-by-Step Deployment Guide

## 📍 Current Status
✅ All code files are created and ready
✅ Mock data (50 entries) is prepared
✅ Database schema is ready
⏳ Need to: Install Node.js → Authenticate → Deploy

---

## STEP 1: Install Node.js (if not installed)

### Option A: Check if Node.js is already installed
Open Terminal and run:
```bash
node --version
```

If you see a version number (like `v18.x.x`), skip to Step 2.

### Option B: Install Node.js via NVM (if not installed)
Run these commands in Terminal:
```bash
export NVM_DIR="$HOME/.nvm"
[ -s "$NVM_DIR/nvm.sh" ] && \. "$NVM_DIR/nvm.sh"
nvm install 18
nvm use 18
node --version
```

**Download Node.js directly (if NVM doesn't work):**
🔗 https://nodejs.org/en/download/
- Download the macOS installer
- Run the installer
- Restart Terminal

---

## STEP 2: Navigate to Project Folder

Open Terminal and run:
```bash
cd "/Users/parthbipinchandranirmal/Documents/FALL 2025/MGMT - 571/FINAL_PROJECT/cloudflare/feedback-dashboard"
```

---

## STEP 3: Install Dependencies

```bash
npm install
```

This will install Wrangler and other required packages.

---

## STEP 4: Authenticate with Cloudflare

### Method 1: Browser Login (Easiest - Recommended)
```bash
npx wrangler login
```

**What happens:**
1. This will open your browser automatically
2. Log in with your Cloudflare credentials:
   - **Email:** parthnirmal1912@gmail.com
   - **Password:** Cloudfl@re26
3. Click "Allow" to authorize
4. Return to Terminal - you'll see "Successfully logged in"

**If browser doesn't open:**
- Copy the URL shown in Terminal
- Paste it in your browser manually
- Complete the login

### Method 2: API Token (Alternative)
If browser login doesn't work:

1. **Go to Cloudflare Dashboard:**
   🔗 https://dash.cloudflare.com/profile/api-tokens

2. **Click "Create Token"**

3. **Click "Get started" next to "Edit Cloudflare Workers"**

4. **Or create Custom Token with these permissions:**
   - Account → Workers Scripts → Edit
   - Account → D1 → Edit
   - Account → AI → Read
   - Account → Workflows → Edit

5. **Copy the token** (shown only once!)

6. **Set it in Terminal:**
   ```bash
   export CLOUDFLARE_API_TOKEN="your-token-here"
   ```

---

## STEP 5: Create D1 Database

Run this command:
```bash
npx wrangler d1 create feedback-db
```

**What to look for in the output:**
You'll see something like:
```
✅ Successfully created DB 'feedback-db'!

[[d1_databases]]
binding = "DB"
database_name = "feedback-db"
database_id = "abc123def456ghi789"  ← COPY THIS ID
```

**⚠️ IMPORTANT:** Copy the `database_id` from the output!

---

## STEP 6: Update wrangler.toml with Database ID

1. **Open the file:**
   ```bash
   open wrangler.toml
   ```
   Or open it in any text editor

2. **Find this line:**
   ```toml
   database_id = "" # Will be filled after database creation
   ```

3. **Replace it with your actual database_id:**
   ```toml
   database_id = "abc123def456ghi789"  # Paste your actual ID here
   ```

4. **Save the file**

---

## STEP 7: Run Database Migrations

```bash
npx wrangler d1 migrations apply feedback-db
```

This creates the feedback table in your database.

---

## STEP 8: Seed Database with Mock Data

```bash
npx wrangler d1 execute feedback-db --file=seed.sql
```

This adds 50 mock feedback entries to your database.

**Verify it worked:**
```bash
npx wrangler d1 execute feedback-db --command="SELECT COUNT(*) FROM feedback"
```

You should see 50 rows.

---

## STEP 9: Deploy to Cloudflare Workers

```bash
npm run deploy
```

**What happens:**
- Your Worker will be deployed
- You'll see output like:
  ```
  ✨  Built successfully
  ✨  Successfully published!
  👷  https://feedback-dashboard.YOUR_SUBDOMAIN.workers.dev
  ```

**Copy the URL** - that's your live dashboard!

---

## STEP 10: Access Your Dashboard

1. **Open the URL** from Step 9 in your browser
2. **You should see:**
   - Dashboard with statistics
   - 50 feedback entries loaded
   - Interactive charts
   - Search functionality
   - "Try It Out" section

---

## 🎯 Testing Your Dashboard

### Test 1: View Existing Feedback
- Scroll down to see the 50 mock feedback entries
- Check that sentiment badges are showing (Positive/Negative/Neutral)

### Test 2: Submit New Feedback
1. Go to "Try It Out" section
2. Enter some feedback text
3. Select a source (e.g., "Discord")
4. Select urgency (e.g., "High")
5. Click "Submit Feedback"
6. You should see "Feedback submitted successfully!"
7. The new feedback should appear in the list

### Test 3: Search Functionality
1. Type something in the search box (e.g., "bug", "performance")
2. Results should filter in real-time

### Test 4: Interactive Charts
1. Click on any segment in the sentiment chart
2. The feedback list should filter to that sentiment
3. Click on source chart segments
4. Click on urgency chart segments

### Test 5: Quick Filter Chips
1. Click on any filter chip (e.g., "🔴 Urgent", "✅ Positive")
2. The chip should highlight
3. Feedback list should filter accordingly
4. Click again to remove filter

---

## 🔗 Important Links

### Cloudflare Dashboard
- **Main Dashboard:** https://dash.cloudflare.com/
- **Workers Dashboard:** https://dash.cloudflare.com/?to=/:account/workers
- **D1 Databases:** https://dash.cloudflare.com/?to=/:account/d1
- **API Tokens:** https://dash.cloudflare.com/profile/api-tokens

### Documentation
- **Workers Docs:** https://developers.cloudflare.com/workers/
- **D1 Docs:** https://developers.cloudflare.com/d1/
- **Workers AI Docs:** https://developers.cloudflare.com/workers-ai/
- **Wrangler CLI:** https://developers.cloudflare.com/workers/wrangler/

### Your Project Files
- **Project Location:** `/Users/parthbipinchandranirmal/Documents/FALL 2025/MGMT - 571/FINAL_PROJECT/cloudflare/feedback-dashboard/`
- **Main Code:** `src/index.js`
- **Config:** `wrangler.toml`
- **Database Schema:** `migrations/0001_create_feedback_table.sql`
- **Mock Data:** `seed.sql`

---

## 🆘 Troubleshooting

### Problem: "node: command not found"
**Solution:** Install Node.js (Step 1)

### Problem: "wrangler: command not found"
**Solution:** Run `npm install` first (Step 3)

### Problem: "Authentication failed"
**Solution:** 
- Make sure 2FA is disabled in Cloudflare
- Try API token method instead
- Check your email/password are correct

### Problem: "Database not found"
**Solution:** 
- Make sure you created the database (Step 5)
- Verify database_id in wrangler.toml matches (Step 6)

### Problem: "Migration failed"
**Solution:**
- Check database_id is correct in wrangler.toml
- Make sure you ran `wrangler d1 create` first

### Problem: "Deployment failed"
**Solution:**
- Check you're authenticated: `npx wrangler whoami`
- Verify wrangler.toml is correct
- Check for syntax errors in src/index.js

---

## ✅ Checklist

- [ ] Node.js installed and working (`node --version`)
- [ ] Navigated to project folder
- [ ] Dependencies installed (`npm install`)
- [ ] Authenticated with Cloudflare (`npx wrangler login`)
- [ ] D1 database created
- [ ] wrangler.toml updated with database_id
- [ ] Migrations applied
- [ ] Database seeded with mock data
- [ ] Worker deployed successfully
- [ ] Dashboard accessible via URL
- [ ] All features tested

---

## 🎉 You're Done!

Once deployed, your dashboard URL will be:
`https://feedback-dashboard.YOUR_SUBDOMAIN.workers.dev`

**For the assignment submission, you'll need:**
1. ✅ Dashboard URL (from deployment)
2. ✅ GitHub repository (optional, but recommended)
3. ✅ Architecture overview (screenshot of Workers bindings)
4. ✅ Product insights (friction log)

---

## 📝 Quick Command Reference

```bash
# Navigate to project
cd "/Users/parthbipinchandranirmal/Documents/FALL 2025/MGMT - 571/FINAL_PROJECT/cloudflare/feedback-dashboard"

# Install dependencies
npm install

# Authenticate
npx wrangler login

# Create database
npx wrangler d1 create feedback-db

# Update wrangler.toml with database_id (manual step)

# Run migrations
npx wrangler d1 migrations apply feedback-db

# Seed data
npx wrangler d1 execute feedback-db --file=seed.sql

# Deploy
npm run deploy
```

---

**Need help?** Check the error message and refer to the Troubleshooting section above.
