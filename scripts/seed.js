/**
 * Seed script to populate D1 database with mock feedback data
 * Run with: node scripts/seed.js
 */

const mockData = require('../../mock_feedback_data.json');

async function seedDatabase() {
  // This script should be run via wrangler d1 execute
  // For now, it outputs SQL statements that can be executed
  
  console.log('Generating SQL insert statements...\n');
  
  const inserts = mockData.map(item => {
    const feedback_text = item.feedback_text.replace(/'/g, "''");
    const themes = (item.themes || '').replace(/'/g, "''");
    const summary = (item.summary || '').replace(/'/g, "''");
    
    return `INSERT INTO feedback (feedback_text, source, timestamp, urgency, sentiment, sentiment_score, themes, summary)
VALUES ('${feedback_text}', '${item.source}', '${item.timestamp}', '${item.urgency}', '${item.sentiment}', ${item.sentiment_score}, '${themes}', '${summary}');`;
  });
  
  console.log(inserts.join('\n'));
  console.log('\n\nTo seed the database, run:');
  console.log('wrangler d1 execute feedback-db --file=seed.sql');
  console.log('\nOr copy the SQL above and execute it via wrangler d1 execute');
}

seedDatabase().catch(console.error);
