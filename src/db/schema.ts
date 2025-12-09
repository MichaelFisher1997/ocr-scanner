import { pgTable, text, timestamp, integer, jsonb, vector } from 'drizzle-orm/pg-core';

// Enable pgvector extension
export const enablePgVector = `
  CREATE EXTENSION IF NOT EXISTS vector;
`;

// Recipes table with vector embeddings for semantic search
export const recipes = pgTable('recipes', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  content: jsonb('content').notNull(),
  pageNumber: integer('page_number'),
  
  // Vector embedding for semantic search (1536 dimensions for OpenAI text-embedding-ada-002)
  embedding: vector('embedding', { dimensions: 1536 }),
  
  // Extracted metadata for filtering
  ingredients: jsonb('ingredients'),
  instructions: jsonb('instructions'),
  tags: jsonb('tags'),
  
  // Source information
  sourcePdf: text('source_pdf'),
  extractedAt: timestamp('extracted_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// Search results table for caching
export const searchHistory = pgTable('search_history', {
  id: text('id').primaryKey(),
  query: text('query').notNull(),
  results: jsonb('results'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Types for TypeScript
export type Recipe = typeof recipes.$inferSelect;
export type NewRecipe = typeof recipes.$inferInsert;