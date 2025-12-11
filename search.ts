import { searchRecipesBySimilarity, searchRecipesByText, getRecipeStats } from './src/db/index.js';
import { generateEmbedding, prepareRecipeForEmbedding } from './src/db/embeddings.js';
import { nanoid } from 'nanoid';

// CLI utility for searching recipes
async function main() {
    const query = process.argv[2];
    const searchType = process.argv[3] || 'text'; // 'text' or 'vector'
    
    if (!query) {
        console.log('Usage: bun run search.ts "search query" [text|vector]');
        console.log('Examples:');
        console.log('  bun run search.ts "pizza"');
        console.log('  bun run search.ts "pizza" vector');
        process.exit(1);
    }
    
    try {
        if (searchType === 'vector') {
            console.log(`🔍 Vector search for: "${query}"`);
            
            // Generate embedding for query
            const queryEmbedding = await generateEmbedding(query);
            
            // Search by similarity
            const results = await searchRecipesBySimilarity(queryEmbedding, 10, 0.7);
            
            console.log(`\nFound ${results.rows.length} recipes:`);
            results.rows.forEach((recipe: any, index: number) => {
                console.log(`${index + 1}. ${recipe.title} (similarity: ${recipe.similarity?.toFixed(3)})`);
                console.log(`   Page: ${recipe.pageNumber} | Source: ${recipe.source_pdf}`);
                console.log(`   Tags: ${recipe.tags?.join(', ')}`);
                console.log('');
            });
            
        } else {
            console.log(`🔍 Text search for: "${query}"`);
            
            // Search by text
            const results = await searchRecipesByText(query, 10);
            
            console.log(`\nFound ${results.rows.length} recipes:`);
            results.rows.forEach((recipe: any, index: number) => {
                console.log(`${index + 1}. ${recipe.title}`);
                console.log(`   Page: ${recipe.pageNumber} | Source: ${recipe.source_pdf}`);
                console.log(`   Tags: ${recipe.tags?.join(', ')}`);
                console.log('');
            });
        }
        
        // Show stats
        const stats = await getRecipeStats();
        console.log(`📊 Total recipes in database: ${stats.total_recipes}`);
        
    } catch (error) {
        console.error('Search failed:', error);
        process.exit(1);
    }
}

main();