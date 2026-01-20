# 🔑 API Token Setup (More Reliable Method)

Since OAuth is timing out, let's use API Token instead. This is actually better!

## Step 1: Create API Token

1. **Open this link in your browser:**
   🔗 https://dash.cloudflare.com/profile/api-tokens

2. **Click "Create Token"**

3. **Click "Get started"** next to **"Edit Cloudflare Workers"**
   - This pre-fills all the permissions you need

4. **OR create a Custom Token:**
   - Click "Create Custom Token"
   - Name it: `Feedback Dashboard Project`
   - Add these permissions:
     - **Account** → **Workers Scripts** → **Edit**
     - **Account** → **D1** → **Edit**
     - **Account** → **AI** → **Read**
     - **Account** → **Workflows** → **Edit**
     - **Account** → **Account Settings** → **Read** (to get account ID)
   - **Account Resources:** Select "Include - All accounts" or select your specific account
   - Click "Continue to summary"
   - Click "Create Token"

5. **⚠️ IMPORTANT:** Copy the token immediately! It's shown only once.
   - It looks like: `abc123def456ghi789jkl012mno345pqr678stu901vwx234yz`

## Step 2: Set Token in Terminal

Run this command (replace with your actual token):

```bash
export CLOUDFLARE_API_TOKEN="your-token-here"
```

**Example:**
```bash
export CLOUDFLARE_API_TOKEN="abc123def456ghi789jkl012mno345pqr678stu901vwx234yz"
```

## Step 3: Verify It Works

```bash
npx wrangler whoami
```

You should see your account email address.

## Step 4: Continue Setup

Once authenticated, continue with:

```bash
# Create database
npx wrangler d1 create feedback-db

# Copy the database_id from output, then update wrangler.toml

# Run migrations
npx wrangler d1 migrations apply feedback-db

# Seed data
npx wrangler d1 execute feedback-db --file=seed.sql

# Deploy
npm run deploy
```

## 💡 Pro Tip

To make the token permanent (so you don't have to export it every time):

1. Open your shell config file:
   ```bash
   nano ~/.zshrc
   ```
   (or `~/.bash_profile` if using bash)

2. Add this line at the end:
   ```bash
   export CLOUDFLARE_API_TOKEN="your-token-here"
   ```

3. Save and reload:
   ```bash
   source ~/.zshrc
   ```

Now the token will be available every time you open Terminal!
