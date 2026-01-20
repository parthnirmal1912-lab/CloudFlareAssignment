# 🔧 Fix Safari HTTPS-Only Error

## Problem
Safari is blocking the OAuth callback because it uses HTTP (localhost) and Safari has HTTPS-Only enabled.

## ✅ Solution 1: Use Chrome or Firefox (Easiest)

1. **Download Chrome:** https://www.google.com/chrome/
   OR
   **Download Firefox:** https://www.mozilla.org/firefox/

2. **Set Chrome/Firefox as default browser** (temporarily)

3. **Run the login command again:**
   ```bash
   npx wrangler login
   ```

4. **Chrome/Firefox will open** and complete the OAuth flow successfully

5. **Switch back to Safari** as default browser after authentication

---

## ✅ Solution 2: Disable HTTPS-Only in Safari (Temporary)

1. **Open Safari**
2. **Go to:** Safari → Settings (or Preferences)
3. **Click:** "Privacy" tab
4. **Uncheck:** "Prevent cross-site tracking" (if enabled)
5. **OR** Look for "HTTPS-Only" or "Secure browsing" settings
6. **Disable HTTPS-Only mode** temporarily
7. **Run:** `npx wrangler login` again
8. **Re-enable HTTPS-Only** after authentication

**Note:** Safari settings vary by version. If you can't find HTTPS-Only setting, use Solution 1 or 3.

---

## ✅ Solution 3: Use API Token (Recommended - No Browser Needed!)

This is the BEST solution - no browser issues at all!

### Step 1: Create API Token

1. **Open:** https://dash.cloudflare.com/profile/api-tokens
2. **Click:** "Create Token"
3. **Click:** "Get started" next to "Edit Cloudflare Workers"
4. **Copy the token** immediately (shown only once!)

### Step 2: Set Token in Terminal

```bash
export CLOUDFLARE_API_TOKEN="your-token-here"
```

Replace `your-token-here` with the actual token you copied.

### Step 3: Verify

```bash
npx wrangler whoami
```

You should see your email address - authentication successful!

### Step 4: Continue Setup

```bash
# Create database
npx wrangler d1 create feedback-db

# Update wrangler.toml with database_id

# Run migrations
npx wrangler d1 migrations apply feedback-db

# Seed data
npx wrangler d1 execute feedback-db --file=seed.sql

# Deploy
npm run deploy
```

---

## 🎯 Quick Recommendation

**Use Solution 3 (API Token)** - It's:
- ✅ More reliable
- ✅ No browser issues
- ✅ Works with any browser settings
- ✅ Faster
- ✅ Better for automation

Just follow Solution 3 steps above!
