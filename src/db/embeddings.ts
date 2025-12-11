import OpenAI from 'openai';

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY!,
  baseURL: process.env.OPENAI_BASE_URL
});

export async function generateEmbedding(text: string): Promise<number[] | null> {
  try {
    // Use dedicated embedding model (not the chat model)
    // Try to trust the environment, fallback to a known standard
    const embeddingModel = process.env.OPENAI_EMBEDDING_MODEL || 'text-embedding-ada-002';

    const response = await client.embeddings.create({
      model: embeddingModel,
      input: text,
    });

    return response.data[0].embedding;
  } catch (error) {
    // Log a warning but don't crash
    console.warn(`[One-time Warning] Semantic search unavailable: Embedding model not supported.`);
    return null;
  }
}

export function prepareRecipeForEmbedding(recipe: any): string {
  // Create a comprehensive text representation of the recipe for embedding
  const parts = [
    recipe.title || '',
    ...(recipe.ingredients || []).map((ing: any) => `${ing.quantity || ''} ${ing.unit || ''} ${ing.name || ''}`.trim()),
    ...(recipe.instructions || []).map((inst: any) => inst.text || ''),
    ...(recipe.tags || [])
  ].filter(Boolean);

  return parts.join('\n');
}