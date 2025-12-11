# OCR Scanner with Database Integration

This enhanced OCR scanner extracts recipes from PDF files and stores them in a PostgreSQL database with vector embeddings for semantic search.

## Features

- ✅ **PDF Processing**: Extracts and analyzes recipe content from PDF files
- ✅ **AI-Powered Analysis**: Uses OpenAI to identify and structure recipe data
- ✅ **Database Storage**: Stores recipes in PostgreSQL with Drizzle ORM
- ✅ **Vector Embeddings**: Semantic search using OpenAI embeddings and pgvector
- ✅ **Graceful Fallback**: Works without database (JSON files only)
- ✅ **Search Tools**: Text and vector similarity search

## Database Setup

### 1. Set up PostgreSQL with pgvector

```bash
# Install PostgreSQL and pgvector extension
# On Ubuntu/Debian:
sudo apt install postgresql postgresql-contrib
sudo -u postgres psql
CREATE DATABASE your_db_name;
\c your_db_name
CREATE EXTENSION IF NOT EXISTS vector;
\q
```

### 2. Configure Environment

Add to your `.env` file:
```env
DATABASE_URL=postgresql://username:password@localhost:5432/your_db_name
OPENAI_API_KEY=your_openai_api_key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=gpt-3.5-turbo
```

### 3. Run Migration

```bash
# Run the migration script
psql $DATABASE_URL -f migrations/001_initial_schema.sql
```

## Usage

### Extract Recipes from PDF

```bash
# Extract pages 405-415 from a PDF
bun run index.ts pizza-cook-book-434.pdf 405 415

# Extract all pages
bun run index.ts pizza-cook-book-434.pdf

# Extract specific page range
bun run index.ts recipe-book.pdf 100 150
```

### Search Recipes

```bash
# Text search
bun run search.ts "pizza"

# Vector similarity search
bun run search.ts "pizza" vector

# Search for specific ingredients
bun run search.ts "chicken pasta"
```

## Development

### Build and Run

```bash
# Development mode
bun run dev

# Build for production
bun run build

# Run built version
bun run dist/index.js
```

### Database Operations

```bash
# Generate migration (if using Drizzle Kit)
bun run db:migrate

# Push schema changes
bun run db:push
```

## Database Schema

### Recipes Table
- `id`: Unique identifier (nanoid)
- `title`: Recipe title
- `content`: Full recipe content (JSON)
- `pageNumber`: Source page number
- `embedding`: Vector embedding for semantic search
- `ingredients`: Extracted ingredients array
- `instructions`: Extracted instructions array
- `tags`: Recipe tags/categories
- `sourcePdf`: Source PDF filename
- `timestamps`: created_at, updated_at, extracted_at

### Search History Table
- `id`: Unique identifier
- `query`: Search query text
- `results`: Cached search results
- `created_at`: When the search was performed

## Search Capabilities

### Text Search
- Full-text search across titles and content
- Case-insensitive matching
- Relevance ranking

### Vector Search
- Semantic similarity using OpenAI embeddings
- Cosine similarity scoring
- Configurable similarity threshold

## Error Handling

The application gracefully handles:
- Missing database connection (falls back to JSON files)
- API rate limits and errors
- Truncated or malformed OpenAI responses
- Missing environment variables

## Files Structure

```
├── src/
│   ├── db/
│   │   ├── schema.ts          # Database schema definition
│   │   ├── index.ts           # Database operations
│   │   └── embeddings.ts      # OpenAI embedding utilities
│   └── index.ts               # Main OCR scanner logic
├── migrations/
│   └── 001_initial_schema.sql # Database setup script
├── search.ts                   # Search utility
├── recipes/                    # JSON output directory
└── dist/                       # Built application
```

## API Limitations

- OpenAI API has rate limits and usage costs
- Vector embeddings require credits
- Large PDFs may need pagination for processing
- Database operations require valid connection string