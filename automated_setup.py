#!/usr/bin/env python3
"""
Automated Cloudflare Setup Script
Uses Cloudflare API to set up Workers, D1, and deploy the dashboard
"""

import requests
import json
import sys
import time
import subprocess
import os

# Cloudflare credentials
CLOUDFLARE_EMAIL = "parthnirmal1912@gmail.com"
CLOUDFLARE_PASSWORD = "Cloudfl@re26"

# Cloudflare API endpoints
API_BASE = "https://api.cloudflare.com/client/v4"

def get_api_token():
    """
    Get API token using email/password
    Note: Cloudflare doesn't support direct email/password auth for API tokens
    This is a placeholder - user needs to create token manually or use wrangler login
    """
    print("⚠️  Cloudflare API requires an API token, not email/password")
    print("Please create an API token at: https://dash.cloudflare.com/profile/api-tokens")
    print("Required permissions:")
    print("  - Workers:Edit")
    print("  - D1:Edit")
    print("  - AI:Read")
    print("  - Account:Read")
    return None

def create_d1_database(api_token, account_id):
    """Create D1 database"""
    url = f"{API_BASE}/accounts/{account_id}/d1/database"
    headers = {
        "Authorization": f"Bearer {api_token}",
        "Content-Type": "application/json"
    }
    data = {
        "name": "feedback-db"
    }
    
    response = requests.post(url, headers=headers, json=data)
    if response.status_code == 200:
        db_info = response.json()
        return db_info["result"]["uuid"]
    else:
        print(f"Error creating D1 database: {response.text}")
        return None

def main():
    print("🚀 Automated Cloudflare Setup")
    print("=" * 50)
    
    # Check if wrangler is available
    try:
        result = subprocess.run(["npx", "wrangler", "--version"], 
                               capture_output=True, text=True, timeout=10)
        print(f"✓ Wrangler found: {result.stdout.strip()}")
    except:
        print("⚠️  Wrangler not found. Installing...")
        subprocess.run(["npm", "install", "-g", "wrangler"], check=True)
    
    print("\n📋 Setup Steps:")
    print("1. Authenticate with Cloudflare (wrangler login)")
    print("2. Create D1 database")
    print("3. Run migrations")
    print("4. Seed data")
    print("5. Deploy Worker")
    print("\n" + "=" * 50)
    
    print("\n🔐 Step 1: Authentication")
    print("Run: wrangler login")
    print("This will open a browser for you to log in")
    input("Press Enter after completing authentication...")
    
    print("\n💾 Step 2: Creating D1 Database...")
    result = subprocess.run(["npx", "wrangler", "d1", "create", "feedback-db"],
                           capture_output=True, text=True)
    print(result.stdout)
    
    if "database_id" in result.stdout or "uuid" in result.stdout:
        print("✓ Database created!")
        print("\n⚠️  IMPORTANT: Update wrangler.toml with the database_id")
        input("Press Enter after updating wrangler.toml...")
    else:
        print("⚠️  Could not parse database ID. Please update wrangler.toml manually.")
    
    print("\n📊 Step 3: Running Migrations...")
    subprocess.run(["npx", "wrangler", "d1", "migrations", "apply", "feedback-db"], check=True)
    
    print("\n🌱 Step 4: Seeding Database...")
    if os.path.exists("seed.sql"):
        subprocess.run(["npx", "wrangler", "d1", "execute", "feedback-db", "--file=seed.sql"], check=True)
        print("✓ Database seeded!")
    else:
        print("⚠️  seed.sql not found")
    
    print("\n🚀 Step 5: Deploying Worker...")
    subprocess.run(["npm", "run", "deploy"], check=True)
    
    print("\n✅ Setup Complete!")
    print("Your dashboard should be live at: https://feedback-dashboard.YOUR_SUBDOMAIN.workers.dev")

if __name__ == "__main__":
    main()
