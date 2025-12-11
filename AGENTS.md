# OCR Scanner Agent Guidelines

## Build Commands
- `bun run dev` - Development mode with watch on index.ts
- `bun run build` - Build TypeScript to ./dist directory
- `bun run start` - Run production build with `bun index.ts`
- `bun index.ts <pdf> [start] [end]` - Process PDF pages (e.g., `bun index.ts pizza-cook-book-434.pdf 400 410`)
- `bun run search.ts <query> [text|vector]` - Search recipes in database (e.g., `bun run search.ts "pizza"`)
- `bun run db:setup` - Database migration helper

## Database Integration
- PostgreSQL with Drizzle ORM and pgvector for semantic search
- Graceful fallback to JSON files if DATABASE_URL not set
- Auto-creates tables and indexes on first run
- Structured data storage: title, ingredients, instructions, tags (no raw JSON blobs)
- Vector embeddings for semantic search (OpenAI embeddings)

## Code Style
- TypeScript with strict mode enabled, ES2022 target, Node.js module resolution
- Default imports only: `import OpenAI from "openai"` (never named imports)
- Use async/await for all async operations, never callbacks
- Interface definitions for complex objects (PascalCase naming)
- Error handling with try/catch blocks, log with console.error
- Function naming: camelCase with descriptive verbs (e.g., `extractAllPagesFromPdf`)
- File naming: kebab-case for files, PascalCase for interfaces
- Use Bun runtime and fs/promises for file operations
- Environment variables with non-null assertion: `process.env.VAR!`
- JSON output with 2-space indentation for consistency
- Database schema in src/db/schema.ts, operations in src/db/index.ts