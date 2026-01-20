-- Add star rating columns (1-5) + whether it was predicted by AI
ALTER TABLE feedback ADD COLUMN star_rating INTEGER;
ALTER TABLE feedback ADD COLUMN star_predicted INTEGER DEFAULT 0;

-- Backfill existing rows if missing rating (simple heuristic based on sentiment)
UPDATE feedback
SET
  star_rating = CASE
    WHEN sentiment = 'Positive' THEN 5
    WHEN sentiment = 'Neutral' THEN 3
    WHEN sentiment = 'Negative' THEN 1
    ELSE 3
  END,
  star_predicted = 1
WHERE star_rating IS NULL;

-- Index for filtering/sorting
CREATE INDEX IF NOT EXISTS idx_star_rating ON feedback(star_rating);
