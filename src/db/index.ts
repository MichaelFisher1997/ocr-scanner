import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { eq } from 'drizzle-orm';
import * as schema from './schema.js';

// Create database connection
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

export const db = drizzle(pool, { schema });

// Helper function to ensure pgvector extension and tables exist
export async function ensurePgVectorExtension() {
  try {
    // Enable pgvector extension
    await db.execute(schema.enablePgVector);
    console.log('✅ pgvector extension is enabled');

    // Create tables if they don't exist
    await createTablesIfNotExists();
    console.log('✅ Database tables ready');
  } catch (error) {
    console.error('❌ Failed to setup database:', error);
    throw error;
  }
}

async function createTablesIfNotExists() {
  try {
    console.log('🔍 Checking existing database schema...');

    // Check if recipes table exists
    const tableCheck = await db.execute(`
      SELECT EXISTS (
        SELECT FROM information_schema.tables 
        WHERE table_schema = 'public' 
        AND table_name = 'recipes'
      );
    `);

    const tableExists = tableCheck.rows[0]?.exists === true;

    if (tableExists) {
      console.log('✅ Tables already exist');
      return;
    }

    console.log('📋 Creating new database tables...');

    // Enable pg_trgm extension for text search (optional)
    try {
      await db.execute('CREATE EXTENSION IF NOT EXISTS pg_trgm;');
    } catch {
      // pg_trgm extension not available, that's ok
    }

    // Create recipes table with new schema
    const createTableSQL = `
      CREATE TABLE IF NOT EXISTS recipes (
        id text PRIMARY KEY,
        title text NOT NULL,
        description text,
        page_number integer,
        embedding vector(1536),
        ingredients jsonb,
        instructions jsonb,
        tags jsonb,
        source_pdf text,
        extracted_at timestamp DEFAULT now() NOT NULL,
        created_at timestamp DEFAULT now() NOT NULL,
        updated_at timestamp DEFAULT now() NOT NULL
      );
    `;

    await db.execute(createTableSQL);
    console.log('✅ Recipes table created');

    // Create vector similarity index
    try {
      await db.execute(`
        CREATE INDEX IF NOT EXISTS recipes_embedding_idx ON recipes 
        USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);
      `);
      console.log('✅ Vector index created');
    } catch (error) {
      console.log('⚠️  Vector index creation failed (may need more data first)');
    }

    // Create text search indexes
    try {
      await db.execute(`CREATE INDEX IF NOT EXISTS recipes_title_idx ON recipes (title);`);
      await db.execute(`CREATE INDEX IF NOT EXISTS recipes_ingredients_idx ON recipes USING gin (ingredients);`);
      await db.execute(`CREATE INDEX IF NOT EXISTS recipes_instructions_idx ON recipes USING gin (instructions);`);
      await db.execute(`CREATE INDEX IF NOT EXISTS recipes_tags_idx ON recipes USING gin (tags);`);
      console.log('✅ Text search indexes created');
    } catch (error) {
      console.log('⚠️  Text search index creation failed:', error);
    }

    // Create search history table
    await db.execute(`
      CREATE TABLE IF NOT EXISTS search_history (
        id text PRIMARY KEY,
        query text NOT NULL,
        results jsonb,
        created_at timestamp DEFAULT now() NOT NULL
      );
    `);

    console.log('✅ Database setup complete');
  } catch (error) {
    console.error('❌ Failed to setup database:', error);
    throw error;
  }
}

// Recipe type for database operations
export interface RecipeInput {
  id: string;
  title: string;
  description?: string | null;
  pageNumber?: number | null;
  embedding?: number[] | null;
  ingredients?: Array<{ name: string; quantity?: number | null; unit?: string }>;
  instructions?: Array<{ step: number; text: string }>;
  tags?: string[];
  sourcePdf?: string | null;
  extractedAt?: Date;
}

// Save a recipe to the database
export async function saveRecipe(recipe: RecipeInput): Promise<void> {
  try {
    // Helper to escape strings for SQL (handles apostrophes in JSON)
    const escapeForSql = (str: string): string => str.replace(/'/g, "''");

    // Format embedding as pgvector string if present
    const embeddingStr = recipe.embedding
      ? `[${recipe.embedding.join(',')}]`
      : null;

    // Escape JSON content for SQL
    const ingredientsJson = escapeForSql(JSON.stringify(recipe.ingredients || []));
    const instructionsJson = escapeForSql(JSON.stringify(recipe.instructions || []));
    const tagsJson = escapeForSql(JSON.stringify(recipe.tags || []));

    await db.execute(`
      INSERT INTO recipes (
        id, title, description, page_number, embedding, 
        ingredients, instructions, tags, source_pdf, extracted_at
      ) VALUES (
        '${escapeForSql(recipe.id)}',
        '${escapeForSql(recipe.title)}',
        ${recipe.description ? `'${escapeForSql(recipe.description)}'` : 'NULL'},
        ${recipe.pageNumber ?? 'NULL'},
        ${embeddingStr ? `'${embeddingStr}'::vector` : 'NULL'},
        '${ingredientsJson}'::jsonb,
        '${instructionsJson}'::jsonb,
        '${tagsJson}'::jsonb,
        ${recipe.sourcePdf ? `'${escapeForSql(recipe.sourcePdf)}'` : 'NULL'},
        ${recipe.extractedAt ? `'${recipe.extractedAt.toISOString()}'` : 'now()'}
      )
      ON CONFLICT (id) DO UPDATE SET
        title = EXCLUDED.title,
        description = EXCLUDED.description,
        page_number = EXCLUDED.page_number,
        embedding = EXCLUDED.embedding,
        ingredients = EXCLUDED.ingredients,
        instructions = EXCLUDED.instructions,
        tags = EXCLUDED.tags,
        source_pdf = EXCLUDED.source_pdf,
        updated_at = now();
    `);
  } catch (error) {
    console.error('Failed to save recipe:', error);
    throw error;
  }

}

// Search recipes by vector similarity
export async function searchRecipesBySimilarity(
  embedding: number[],
  limit: number = 10,
  similarityThreshold: number = 0.7
) {
  try {
    return db.execute(`
      SELECT 
        r.id, 
        r.title, 
        r.description,
        r.ingredients,
        r.instructions,
        r.tags,
        r.page_number as "pageNumber",
        r.source_pdf as "sourcePdf",
        r.extracted_at as "extractedAt",
        1 - (r.embedding <=> '[${embedding.join(',')}]') as similarity
      FROM recipes r
      WHERE r.embedding IS NOT NULL
        AND 1 - (r.embedding <=> '[${embedding.join(',')}]') > ${similarityThreshold}
      ORDER BY r.embedding <=> '[${embedding.join(',')}]'
      LIMIT ${limit}
    `);
  } catch (error) {
    // Return empty results if table doesn't exist
    return { rows: [] };
  }
}

// Search recipes by text (title/description)
export async function searchRecipesByText(query: string, limit: number = 10) {
  try {
    const escapedQuery = query.replace(/'/g, "''");
    return db.execute(`
      SELECT 
        r.id, 
        r.title, 
        r.description,
        r.ingredients,
        r.instructions,
        r.tags,
        r.page_number as "pageNumber",
        r.source_pdf as "sourcePdf",
        r.extracted_at as "extractedAt"
      FROM recipes r
      WHERE 
        r.title ILIKE '%${escapedQuery}%' OR
        r.description ILIKE '%${escapedQuery}%'
      ORDER BY 
        CASE 
          WHEN r.title ILIKE '%${escapedQuery}%' THEN 1
          ELSE 2
        END,
        r.extracted_at DESC
      LIMIT ${limit}
    `);
  } catch (error) {
    // Return empty results if table doesn't exist
    return { rows: [] };
  }
}

// Get a recipe by ID
export async function getRecipeById(id: string) {
  try {
    const result = await db.select().from(schema.recipes).where(eq(schema.recipes.id, id));
    return result[0] || null;
  } catch (error) {
    return null;
  }
}

// Get all recipes with pagination
export async function getAllRecipes(limit: number = 50, offset: number = 0) {
  try {
    return db.select({
      id: schema.recipes.id,
      title: schema.recipes.title,
      description: schema.recipes.description,
      ingredients: schema.recipes.ingredients,
      instructions: schema.recipes.instructions,
      tags: schema.recipes.tags,
      pageNumber: schema.recipes.pageNumber,
      sourcePdf: schema.recipes.sourcePdf,
      extractedAt: schema.recipes.extractedAt,
    })
      .from(schema.recipes)
      .orderBy(schema.recipes.extractedAt)
      .limit(limit)
      .offset(offset);
  } catch (error) {
    return [];
  }
}

// Get recipe statistics
export async function getRecipeStats() {
  try {
    const result = await db.execute(`
      SELECT 
        COUNT(*) as total_recipes,
        COUNT(DISTINCT source_pdf) as unique_pdfs,
        COUNT(embedding) as recipes_with_embeddings,
        MAX(extracted_at) as last_extracted
      FROM recipes
    `);
    return result.rows[0] || {
      total_recipes: 0,
      unique_pdfs: 0,
      recipes_with_embeddings: 0,
      last_extracted: null
    };
  } catch (error) {
    // If table doesn't exist or query fails, return empty stats
    return {
      total_recipes: 0,
      unique_pdfs: 0,
      recipes_with_embeddings: 0,
      last_extracted: null
    };
  }
}

// Delete a recipe by ID
export async function deleteRecipe(id: string): Promise<boolean> {
  try {
    const result = await db.delete(schema.recipes).where(eq(schema.recipes.id, id));
    return true;
  } catch (error) {
    console.error('Failed to delete recipe:', error);
    return false;
  }
}

// Update a recipe by ID (partial update)
export async function updateRecipe(id: string, updates: Partial<RecipeInput>): Promise<boolean> {
  try {
    const escapeForSql = (str: string): string => str.replace(/'/g, "''");

    const setClauses: string[] = [];

    if (updates.title !== undefined) {
      setClauses.push(`title = '${escapeForSql(updates.title)}'`);
    }
    if (updates.description !== undefined) {
      setClauses.push(updates.description ? `description = '${escapeForSql(updates.description)}'` : 'description = NULL');
    }
    if (updates.pageNumber !== undefined) {
      setClauses.push(updates.pageNumber !== null ? `page_number = ${updates.pageNumber}` : 'page_number = NULL');
    }
    if (updates.ingredients !== undefined) {
      setClauses.push(`ingredients = '${escapeForSql(JSON.stringify(updates.ingredients))}'::jsonb`);
    }
    if (updates.instructions !== undefined) {
      setClauses.push(`instructions = '${escapeForSql(JSON.stringify(updates.instructions))}'::jsonb`);
    }
    if (updates.tags !== undefined) {
      setClauses.push(`tags = '${escapeForSql(JSON.stringify(updates.tags))}'::jsonb`);
    }
    if (updates.sourcePdf !== undefined) {
      setClauses.push(updates.sourcePdf ? `source_pdf = '${escapeForSql(updates.sourcePdf)}'` : 'source_pdf = NULL');
    }
    if (updates.embedding !== undefined) {
      if (updates.embedding) {
        setClauses.push(`embedding = '[${updates.embedding.join(',')}]'::vector`);
      } else {
        setClauses.push('embedding = NULL');
      }
    }

    if (setClauses.length === 0) {
      return true; // Nothing to update
    }

    setClauses.push('updated_at = now()');

    await db.execute(`
      UPDATE recipes 
      SET ${setClauses.join(', ')}
      WHERE id = '${escapeForSql(id)}'
    `);

    return true;
  } catch (error) {
    console.error('Failed to update recipe:', error);
    return false;
  }
}

// Get total recipe count
export async function getRecipeCount(): Promise<number> {
  try {
    const result = await db.execute('SELECT COUNT(*) as count FROM recipes');
    const count = result.rows[0]?.count;
    return typeof count === 'number' ? count : parseInt(String(count || '0'), 10);
  } catch (error) {
    return 0;
  }
}

// Search recipes by tags
export async function searchRecipesByTags(tags: string[], limit: number = 50): Promise<any[]> {
  try {
    if (tags.length === 0) return [];

    const tagConditions = tags.map(tag => `tags @> '"${tag.replace(/'/g, "''")}"'`).join(' OR ');

    const result = await db.execute(`
      SELECT 
        id, title, description, ingredients, instructions, tags,
        page_number as "pageNumber", source_pdf as "sourcePdf", extracted_at as "extractedAt"
      FROM recipes
      WHERE ${tagConditions}
      ORDER BY extracted_at DESC
      LIMIT ${limit}
    `);

    return result.rows;
  } catch (error) {
    console.error('Failed to search by tags:', error);
    return [];
  }
}

// Get recipes by source PDF
export async function getRecipesBySourcePdf(sourcePdf: string): Promise<any[]> {
  try {
    const escapedPdf = sourcePdf.replace(/'/g, "''");
    const result = await db.execute(`
      SELECT 
        id, title, description, ingredients, instructions, tags,
        page_number as "pageNumber", source_pdf as "sourcePdf", extracted_at as "extractedAt"
      FROM recipes
      WHERE source_pdf = '${escapedPdf}'
      ORDER BY page_number ASC
    `);
    return result.rows;
  } catch (error) {
    console.error('Failed to get recipes by source PDF:', error);
    return [];
  }
}

// Bulk delete recipes by IDs
export async function deleteRecipes(ids: string[]): Promise<number> {
  try {
    if (ids.length === 0) return 0;

    const escapedIds = ids.map(id => `'${id.replace(/'/g, "''")}'`).join(', ');
    await db.execute(`DELETE FROM recipes WHERE id IN (${escapedIds})`);
    return ids.length;
  } catch (error) {
    console.error('Failed to bulk delete recipes:', error);
    return 0;
  }
}

// Reset the entire database (Nuke)
export async function resetDatabase(): Promise<boolean> {
  try {
    await db.execute('TRUNCATE TABLE recipes CASCADE');
    return true;
  } catch (error) {
    console.error('Failed to reset database:', error);
    return false;
  }
}