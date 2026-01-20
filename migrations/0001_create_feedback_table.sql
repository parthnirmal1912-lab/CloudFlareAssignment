-- Create feedback table
CREATE TABLE IF NOT EXISTS feedback (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    feedback_text TEXT NOT NULL,
    source TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    urgency TEXT NOT NULL,
    sentiment TEXT,
    sentiment_score REAL,
    themes TEXT,
    summary TEXT,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

-- Create index for faster searches
CREATE INDEX IF NOT EXISTS idx_source ON feedback(source);
CREATE INDEX IF NOT EXISTS idx_sentiment ON feedback(sentiment);
CREATE INDEX IF NOT EXISTS idx_urgency ON feedback(urgency);
CREATE INDEX IF NOT EXISTS idx_timestamp ON feedback(timestamp);
