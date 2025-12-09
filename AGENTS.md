# OCR Scanner Agent Guidelines

## Build Commands
- `bun run dev` - Development mode with watch on index.ts
- `bun run build` - Build TypeScript to ./dist directory
- `bun run start` - Run production build with `bun index.ts`
- `bun index.ts <pdf> [start] [end]` - Process PDF pages (e.g., `bun index.ts pizza-cook-book-434.pdf 400 410`)
- TypeScript compilation is handled automatically by Bun build system

## Code Style
- TypeScript with strict mode enabled, ES2022 target, ESNext modules
- Default imports only: `import OpenAI from "openai"` (never named imports)
- Use async/await for all async operations, never callbacks
- Interface definitions for complex objects (PascalCase naming)
- Error handling with try/catch blocks, log with console.error
- Function naming: camelCase with descriptive verbs (e.g., `extractAllPagesFromPdf`)
- File naming: kebab-case for files, PascalCase for interfaces
- Use Bun runtime and fs/promises for file operations
- Environment variables with non-null assertion: `process.env.VAR!`
- JSON output with 2-space indentation for consistency
- No current lint/test commands configured