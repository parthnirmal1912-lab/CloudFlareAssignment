#!/bin/bash

# Automated Setup Script for Feedback Dashboard
# This script sets up everything needed for the Cloudflare Workers project

set -e

echo "🚀 Starting Feedback Dashboard Setup..."

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Check if Node.js is installed
if ! command -v node &> /dev/null; then
    echo -e "${YELLOW}Node.js not found. Installing Node.js 18...${NC}"
    export NVM_DIR="$HOME/.nvm"
    if [ -s "$NVM_DIR/nvm.sh" ]; then
        . "$NVM_DIR/nvm.sh"
        nvm install 18
        nvm use 18
    else
        echo "Please install Node.js 18+ manually"
        exit 1
    fi
fi

echo -e "${GREEN}✓ Node.js $(node --version)${NC}"
echo -e "${GREEN}✓ npm $(npm --version)${NC}"

# Install dependencies
echo -e "${BLUE}Installing dependencies...${NC}"
npm install

# Install wrangler globally if not present
if ! command -v wrangler &> /dev/null; then
    echo -e "${BLUE}Installing Wrangler CLI...${NC}"
    npm install -g wrangler
fi

echo -e "${GREEN}✓ Wrangler installed${NC}"

# Authenticate with Cloudflare
echo -e "${YELLOW}⚠️  Cloudflare Authentication Required${NC}"
echo -e "${BLUE}Please run: wrangler login${NC}"
echo -e "${BLUE}This will open a browser for you to log in with your Cloudflare credentials${NC}"
echo ""
echo "After authentication, run the following commands:"
echo ""
echo "1. Create D1 database:"
echo "   wrangler d1 create feedback-db"
echo ""
echo "2. Update wrangler.toml with the database_id from step 1"
echo ""
echo "3. Run migrations:"
echo "   wrangler d1 migrations apply feedback-db"
echo ""
echo "4. Seed database:"
echo "   wrangler d1 execute feedback-db --file=seed.sql"
echo ""
echo "5. Deploy:"
echo "   npm run deploy"
echo ""

echo -e "${GREEN}Setup script completed!${NC}"
