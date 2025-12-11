-- Database migration script for OCR Scanner
-- Run this once to set up the database schema

-- Enable pgvector extension for embeddings
CREATE EXTENSION IF NOT EXISTS vector;

-- Create recipes table
CREATE TABLE IF NOT EXISTS recipes (
  id text PRIMARY KEY,
  title text NOT NULL,
  content jsonb NOT NULL,
  page_number integer,
  
  -- Vector embedding for semantic search (1536 dimensions for OpenAI text-embedding-ada-002)
  embedding vector(1536),
  
  -- Extracted metadata for filtering
  ingredients jsonb,
  instructions jsonb,
  tags jsonb,
  
  -- Source information
  source_pdf text,
  extracted_at timestamp DEFAULT now() NOT NULL,
  created_at timestamp DEFAULT now() NOT NULL,
  updated_at timestamp DEFAULT now() NOT NULL
);

-- Create index for vector similarity search
CREATE INDEX IF NOT EXISTS recipes_embedding_idx ON recipes 
USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Create indexes for text search
CREATE INDEX IF NOT EXISTS recipes_title_idx ON recipes USING gin (title gin_trgm_ops);
CREATE INDEX IF NOT EXISTS recipes_content_idx ON recipes USING gin (content gin_trgm_ops);
CREATE INDEX IF NOT EXISTS recipes_ingredients_idx ON recipes USING gin (ingredients);
CREATE INDEX IF NOT EXISTS recipes_tags_idx ON recipes USING gin (tags);

-- Create search history table for caching
CREATE TABLE IF NOT EXISTS search_history (
  id text PRIMARY KEY,
  query text NOT NULL,
  results jsonb,
  created_at timestamp DEFAULT now() NOT NULL
);

-- Create index for search history
CREATE INDEX IF NOT EXISTS search_history_query_idx ON search_history USING gin (query gin_trgm_ops);

-- Create function to update the updated_at timestamp
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$$ language 'plpgsql';

-- Create trigger for recipes table
DROP TRIGGER IF EXISTS update_recipes_updated_at ON recipes;
CREATE TRIGGER update_recipes_updated_at
    BEFORE UPDATE ON recipes
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- Grant permissions (adjust as needed for your setup)
-- GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO your_user;
-- GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO your_user;

-- Enable Row Level Security (optional - configure as needed)
-- ALTER TABLE recipes ENABLE ROW LEVEL SECURITY;
-- ALTER TABLE search_history ENABLE ROW LEVEL SECURITY;