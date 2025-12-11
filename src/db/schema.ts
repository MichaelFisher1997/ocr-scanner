import { pgTable, text, timestamp, integer, jsonb, vector } from 'drizzle-orm/pg-core';

// Enable pgvector extension
export const enablePgVector = `
  CREATE EXTENSION IF NOT EXISTS vector;
`;

// Recipes table - using JSONB for simpler storage for now
export const recipes = pgTable('recipes', {
  id: text('id').primaryKey(),
  title: text('title').notNull(),
  description: text('description'), // Optional description/summary
  pageNumber: integer('page_number'),

  // JSONB columns for flexible data
  ingredients: jsonb('ingredients'),
  instructions: jsonb('instructions'),
  tags: jsonb('tags'),

  // Vector embedding for semantic search (1536 dimensions for OpenAI text-embedding-ada-002) - nullable
  embedding: vector('embedding', { dimensions: 1536 }),

  // Source information
  sourcePdf: text('source_pdf'),
  extractedAt: timestamp('extracted_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

/* Normalized tables (unused for now)
// Ingredients table - normalized for proper relationships
export const ingredients = pgTable('ingredients', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  unit: text('unit'),
  notes: text('notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Tags table - normalized for proper relationships
export const tags = pgTable('tags', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Recipe-ingredient join table
export const recipeIngredients = pgTable('recipe_ingredients', {
  recipeId: text('recipe_id').notNull().references(() => recipes.id, { onDelete: 'cascade' }),
  ingredientId: text('ingredient_id').notNull().references(() => ingredients.id, { onDelete: 'cascade' }),
  quantity: text('quantity'), // Can be numeric or text like "1/2 cup"
  unit: text('unit'),
  preparation: text('preparation'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Recipe-tag join table
export const recipeTags = pgTable('recipe_tags', {
  recipeId: text('recipe_id').notNull().references(() => recipes.id, { onDelete: 'cascade' }),
  tagId: text('tag_id').notNull().references(() => tags.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});
*/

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
// export type Ingredient = typeof ingredients.$inferSelect;
// export type Tag = typeof tags.$inferSelect;

// Helper function to extract structured data from OpenAI response
export function extractRecipeData(openaiResponse: any) {
  // Handle both response formats
  const recipe = openaiResponse.recipe || openaiResponse;

  return {
    title: recipe.title || 'Untitled Recipe',
    description: recipe.description || null,
    ingredients: recipe.ingredients || [],
    instructions: recipe.instructions || [],
    tags: recipe.tags || [],
    // Create embedding text from structured data
    embeddingText: [
      recipe.title || '',
      ...(recipe.ingredients || []).map((ing: any) => `${ing.quantity || ''} ${ing.unit || ''} ${ing.name || ''}`.trim()),
      ...(recipe.instructions || []).map((inst: any) => inst.text || ''),
      ...(recipe.tags || [])
    ].filter(Boolean).join('\n')
  };
}