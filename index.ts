import OpenAI from "openai";
import { config } from "dotenv";
import fs from "fs/promises";
import path from "path";
import pdf from "pdf-parse";
import { nanoid } from 'nanoid';

// Database imports (optional - will gracefully fail if DATABASE_URL not set)
let dbAvailable = false;
let ensurePgVectorExtension: any, saveRecipe: any, getRecipeStats: any;
let generateEmbedding: any, prepareRecipeForEmbedding: any;

try {
  if (process.env.DATABASE_URL) {
    const dbModule = await import('./src/db/index.js');
    const embeddingModule = await import('./src/db/embeddings.js');
    
    ensurePgVectorExtension = dbModule.ensurePgVectorExtension;
    saveRecipe = dbModule.saveRecipe;
    getRecipeStats = dbModule.getRecipeStats;
    generateEmbedding = embeddingModule.generateEmbedding;
    prepareRecipeForEmbedding = embeddingModule.prepareRecipeForEmbedding;
    
    dbAvailable = true;
    console.log("✅ Database integration loaded");
  }
} catch {
  // Silently fail - no database available
  dbAvailable = false;
}

config();

const client = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY!,
    baseURL: process.env.OPENAI_BASE_URL
});

interface RecipeExtraction {
    isRecipe: boolean;
    title?: string;
    content?: string;
    pageType?: 'recipe' | 'index' | 'toc' | 'other';
    recipe?: {
        id: string;
        title: string;
        ingredients: Array<{name: string; quantity: number; unit: string}>;
        instructions: Array<{step: number; text: string}>;
        tags: string[];
        source: {extractedAt: string};
    };
}

async function extractAllPagesFromPdf(pdfPath: string): Promise<{ text: string; numpages: number }> {
    try {
        const pdfBuffer = await fs.readFile(pdfPath);
        const data = await pdf(pdfBuffer);
        return { text: data.text, numpages: data.numpages };
    } catch (error) {
        console.error("Error reading PDF:", error);
        return { text: '', numpages: 0 };
    }
}

function cleanJsonResponse(content: string): string {
    // Remove any leading/trailing whitespace
    let cleaned = content.trim();
    
    // Remove OpenAI box markers if present
    cleaned = cleaned.replace(/^<\|begin_of_box\|>\s*/i, '');
    cleaned = cleaned.replace(/\s*<\|end_of_box\|>$/i, '');
    
    // Remove markdown code blocks if present
    cleaned = cleaned.replace(/^```json\s*\n?/i, '');
    cleaned = cleaned.replace(/\n```\s*$/i, '');
    
    // Remove any remaining ``` markers
    cleaned = cleaned.replace(/^```\s*\n?/i, '');
    cleaned = cleaned.replace(/\n```\s*$/i, '');
    
    // Remove any stray < or > characters that might be causing issues
    cleaned = cleaned.replace(/^[<>]/, '');
    cleaned = cleaned.replace(/[<>]$/, '');
    
    // Find first { character and start from there (handles invisible characters)
    const jsonStart = cleaned.indexOf('{');
    if (jsonStart > 0) {
        cleaned = cleaned.substring(jsonStart);
    }
    
    // Remove any remaining non-printable characters before the JSON
    cleaned = cleaned.replace(/^[^\x20-\x7E]*{/, '{');
    
    return cleaned.trim();
}

async function analyzeTextContent(text: string, pageNum: number): Promise<RecipeExtraction> {
    try {
        const response = await client.chat.completions.create({
            model: process.env.OPENAI_MODEL!,
            messages: [
                {
                    role: "system",
                    content: `You are analyzing pages from a recipe book. For each page of text, determine:
1. Is this a recipe page? (contains ingredients, instructions, cooking times, etc.)
2. If it's a recipe, extract the complete recipe content and format it nicely
3. If it's not a recipe, identify what type of page it is (table of contents, index, introduction, blank page, etc.)

Be conservative - only mark as recipe if you see clear evidence like ingredients lists, step-by-step instructions, oven temperatures, etc.

IMPORTANT: Respond ONLY with a single valid JSON object. No code blocks, no markdown, no extra text. Start your response immediately with {. For recipes, use this exact structure:
{"isRecipe": true, "pageType": "recipe", "recipe": {"id": "recipe_slug", "title": "Recipe Name", "ingredients": [{"name": "ingredient", "quantity": 1, "unit": "cup"}], "instructions": [{"step": 1, "text": "instruction"}], "tags": ["tag"], "source": {"extractedAt": "2025-12-09T00:00:00Z"}}}`
                },
                {
                    role: "user",
                    content: `Analyze page ${pageNum} text and extract recipe content if present:\n\n${text.substring(0, 1500)}`
                }
            ],
            max_tokens: 1000
        });

        const content = response.choices[0].message.content;
        if (!content) {
            return { isRecipe: false, pageType: 'other' };
        }

        try {
            const cleanedContent = cleanJsonResponse(content);
            const parsed = JSON.parse(cleanedContent);
            
            // If the content field contains escaped JSON, parse it again
            if (parsed.content && typeof parsed.content === 'string' && parsed.content.includes('\\n')) {
                try {
                    const innerParsed = JSON.parse(parsed.content);
                    return {
                        isRecipe: innerParsed.isRecipe,
                        pageType: innerParsed.pageType,
                        title: innerParsed.title,
                        content: innerParsed.content
                    };
                } catch {
                    // If inner parsing fails, clean up the escaped content
                    return {
                        isRecipe: parsed.isRecipe,
                        pageType: parsed.pageType,
                        title: parsed.title,
                        content: parsed.content.replace(/\\n/g, '\n').replace(/\\"/g, '"')
                    };
                }
            }
            
            return parsed;
        } catch (error) {
            // Handle truncated JSON responses (any syntax error) gracefully
            if (error instanceof SyntaxError) {
                try {
                    // Try to extract what we can from the truncated response
                    const titleMatch = content.match(/"title"\s*:\s*"([^"]*)"/);
                    const isRecipeMatch = content.includes('"isRecipe": true');
                    const idMatch = content.match(/"id"\s*:\s*"([^"]*)"/);
                    
                    if (isRecipeMatch) {
                        console.log(`Found partial recipe data for page ${pageNum}, saving truncated content`);
                        
                        // Try to parse the content to extract what we can
                        let recipeContent = null;
                        try {
                            const cleanedContent = cleanJsonResponse(content);
                            
                            // Try to complete truncated JSON by finding the structure
                            // Count braces to see if we're missing closing ones
                            const openBraces = (cleanedContent.match(/\{/g) || []).length;
                            const closeBraces = (cleanedContent.match(/\}/g) || []).length;
                            
                            let completeContent = cleanedContent;
                            if (openBraces > closeBraces) {
                                // Add missing closing braces
                                completeContent = cleanedContent + '}'.repeat(openBraces - closeBraces);
                            }
                            
                            // Try to fix unterminated strings
                            if (completeContent.includes('"text": "') && !completeContent.match(/"text":\s*"[^"]*"\s*\]/)) {
                                // Find the last unterminated string and close it
                                completeContent = completeContent.replace(/"text":\s*"([^"]*)$/, '"text": "$1", "truncated": true');
                            }
                            
                            recipeContent = JSON.parse(completeContent);
                        } catch (parseError) {
                            // If JSON parsing fails, try to extract data manually from the raw content
                            try {
                                // Extract recipe data from the raw OpenAI response
                                const idMatch = content.match(/"id"\s*:\s*"([^"]*)"/);
                                const titleMatch = content.match(/"title"\s*:\s*"([^"]*)"/);
                                
                                // Try to extract ingredients
                                let ingredients: Array<{name: string; quantity: number | null; unit: string}> = [];
                                const ingredientsMatch = content.match(/"ingredients"\s*:\s*\[([\s\S]*?)\]/);
                                if (ingredientsMatch) {
                                    const ingredientText = ingredientsMatch[1];
                                    const ingredientItems = ingredientText.split(/},\s*\{/).map(item => {
                                        const nameMatch = item.match(/"name"\s*:\s*"([^"]*)"/);
                                        const quantityMatch = item.match(/"quantity"\s*:\s*([^,\s\}]*)/);
                                        const unitMatch = item.match(/"unit"\s*:\s*"([^"]*)"/);
                                        
                                        return {
                                            name: nameMatch ? nameMatch[1] : 'unknown',
                                            quantity: quantityMatch && quantityMatch[1] !== 'null' ? parseFloat(quantityMatch[1]) : null,
                                            unit: unitMatch ? unitMatch[1] : ''
                                        };
                                    }).filter(item => item.name !== 'unknown');
                                    
                                    ingredients = ingredientItems;
                                }
                                
                                // Try to extract first instruction
                                let instructions: Array<{step: number; text: string}> = [];
                                const instructionMatch = content.match(/"instructions"\s*:\s*\[\s*\{\s*"step"\s*:\s*1\s*,\s*"text"\s*:\s*"([^"]*)"/);
                                if (instructionMatch) {
                                    instructions = [{
                                        step: 1,
                                        text: instructionMatch[1] + "..."
                                    }];
                                }
                                
                                recipeContent = {
                                    isRecipe: true,
                                    pageType: 'recipe',
                                    id: idMatch ? idMatch[1] : `recipe-page-${pageNum}`,
                                    title: titleMatch ? titleMatch[1] : `Recipe from Page ${pageNum}`,
                                    ingredients: ingredients,
                                    instructions: instructions,
                                    tags: ['extracted', 'truncated'],
                                    source: { extractedAt: new Date().toISOString() },
                                    originalContent: content
                                };
                            } catch (manualError) {
                                // If manual extraction fails, create a minimal structure
                                recipeContent = {
                                    isRecipe: true,
                                    pageType: 'recipe',
                                    title: titleMatch ? titleMatch[1] : `Recipe from Page ${pageNum}`,
                                    rawContent: content,
                                    extractedAt: new Date().toISOString(),
                                    truncated: true
                                };
                            }
                        }
                        
                        return {
                            isRecipe: true,
                            pageType: 'recipe',
                            title: titleMatch ? titleMatch[1] : `Recipe from Page ${pageNum}`,
                            content: recipeContent
                        };
                    }
                } catch (truncatedError) {
                    // Silently fail for truncated content - no logging needed
                }
            }
            
            // Fallback if JSON parsing fails
            const hasRecipeKeywords = text.toLowerCase().includes('ingredients') || 
                                   text.toLowerCase().includes('instructions') || 
                                   text.toLowerCase().includes('preheat') ||
                                   text.toLowerCase().includes('bake') ||
                                   text.toLowerCase().includes('minutes');
            
            return {
                isRecipe: hasRecipeKeywords,
                pageType: hasRecipeKeywords ? 'recipe' : 'other',
                content: content
            };
        }
    } catch (error) {
        console.error(`Error analyzing page ${pageNum}:`, error);
        return { isRecipe: false, pageType: 'other' };
    }
}

function splitTextIntoPages(text: string, numPages: number): string[] {
    // Simple heuristic to split text into pages
    const lines = text.split('\n');
    const pages: string[] = [];
    let currentPage = '';
    
    for (const line of lines) {
        // Check for page break patterns
        if (line.match(/^\d+\s*$/i) || 
            line.toLowerCase().includes('page') ||
            currentPage.length > 1500) { // Rough page length limit
            if (currentPage.trim()) {
                pages.push(currentPage.trim());
            }
            currentPage = '';
        } else {
            currentPage += line + '\n';
        }
    }
    
    if (currentPage.trim()) {
        pages.push(currentPage.trim());
    }
    
    // If we don't have enough pages, pad with empty ones
    while (pages.length < numPages) {
        pages.push('');
    }
    
    return pages.slice(0, numPages);
}

async function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

function sanitizeFileName(name: string): string {
    return name
        .replace(/[^\w\s-]/g, '') // Remove special characters except spaces and hyphens
        .replace(/\s+/g, '-') // Replace spaces with hyphens
        .toLowerCase()
        .substring(0, 50); // Limit length
}

async function saveRecipeAsJson(extraction: any, pageNum: number): Promise<void> {
    const outputDir = "./recipes";
    
    // Ensure output directory exists
    await fs.mkdir(outputDir, { recursive: true });
    
    const title = extraction.title || extraction.recipe?.title || `Recipe_Page_${pageNum}`;
    const fileName = sanitizeFileName(title);
    const filePath = path.join(outputDir, `${fileName}.json`);
    
    // Handle different content formats
    let recipeData;
    
    if (extraction.recipe) {
        // New format with nested recipe object
        recipeData = {
            title: extraction.title || extraction.recipe.title || `Recipe from Page ${pageNum}`,
            content: extraction.recipe,
            pageNumber: pageNum,
            extractedAt: new Date().toISOString()
        };
    } else if (extraction.content && typeof extraction.content === 'object') {
        // Content is already a parsed object
        recipeData = {
            title: extraction.title || `Recipe from Page ${pageNum}`,
            content: extraction.content,
            pageNumber: pageNum,
            extractedAt: new Date().toISOString()
        };
    } else if (extraction.content && typeof extraction.content === 'string') {
        // Handle truncated/raw content - try to clean it up
        let cleanedContent = extraction.content;
        
        // If it's wrapped in OpenAI markers, clean it up
        if (cleanedContent.includes('<|begin_of_box|>')) {
            cleanedContent = cleanedContent.replace(/^.*?<\|begin_of_box\|>/s, '');
            cleanedContent = cleanedContent.replace(/<\|end_of_box\|>.*$/s, '');
        }
        
        // Try to parse the cleaned content, if it fails, save as raw text
        try {
            const parsed = JSON.parse(cleanedContent);
            recipeData = {
                title: extraction.title || `Recipe from Page ${pageNum}`,
                content: parsed,
                pageNumber: pageNum,
                extractedAt: new Date().toISOString()
            };
        } catch {
            // If parsing fails, save the cleaned content as-is
            recipeData = {
                title: extraction.title || `Recipe from Page ${pageNum}`,
                content: cleanedContent,
                pageNumber: pageNum,
                extractedAt: new Date().toISOString()
            };
        }
    } else {
        // Fallback format
        recipeData = {
            title: extraction.title || `Recipe from Page ${pageNum}`,
            content: extraction.content || extraction,
            pageNumber: pageNum,
            extractedAt: new Date().toISOString()
        };
    }
    
    await fs.writeFile(filePath, JSON.stringify(recipeData, null, 2));
    console.log(`💾 Saved recipe: ${fileName}.json`);
    
    // Save to database if available (don't let this fail the whole process)
    if (dbAvailable && saveRecipe) {
        try {
            await saveRecipeToDatabase(recipeData, fileName);
        } catch (error) {
            // Silently continue - JSON files are the priority
            console.log(`⚠️  Skipped database save for ${recipeData.title}`);
        }
    }
}

async function saveRecipeToDatabase(recipeData: any, fileName: string): Promise<void> {
    if (!dbAvailable) {
        return; // Gracefully skip if no database
    }
    
    // Generate unique ID
    const id = nanoid();
    
    try {
        // Extract recipe content and parse into structured data
        const recipeContent = recipeData.content.isRecipe ? recipeData.content.recipe || recipeData.content : recipeData.content;
        
        // Use structured extraction
        const structuredData = {
            title: recipeData.title || recipeContent.title || 'Untitled Recipe',
            description: recipeContent.description || null,
            ingredients: recipeContent.ingredients || [],
            instructions: recipeContent.instructions || [],
            tags: recipeContent.tags || []
        };
        
        // Try to generate embedding (optional - don't fail if this fails)
        let embedding = null;
        try {
            const recipeText = [
                structuredData.title,
                ...structuredData.ingredients.map((ing: any) => `${ing.quantity || ''} ${ing.unit || ''} ${ing.name || ''}`.trim()),
                ...structuredData.instructions.map((inst: any) => inst.text || ''),
                ...structuredData.tags
            ].filter(Boolean).join('\n');
            
            embedding = await generateEmbedding(recipeText);
        } catch {
            // Embedding failed, that's ok - save without it
            console.log(`⚠️  No embedding generated for ${structuredData.title}`);
        }
        
        // Prepare database record with structured data (no content field)
        const dbRecipe = {
            id,
            title: structuredData.title,
            description: structuredData.description,
            pageNumber: recipeData.pageNumber,
            embedding, // This can be null
            ingredients: structuredData.ingredients,
            instructions: structuredData.instructions,
            tags: structuredData.tags,
            sourcePdf: path.basename(process.argv[2] || 'unknown.pdf'),
            extractedAt: new Date(),
        };
        
        // Save to database
        await saveRecipe(dbRecipe);
        console.log(`🗄️  Saved to database: ${id}`);
    } catch (error) {
        // Log but don't fail - JSON files are the priority
        console.log(`⚠️  Failed to save ${recipeData.title} to database`);
    }
}

async function processPdf(pdfPath: string, startPage: number = 400, endPage: number = 410): Promise<void> {
    console.log(`Processing PDF pages ${startPage}-${endPage}:`, pdfPath);
    
    try {
        // Extract all text from PDF
        const { text, numpages } = await extractAllPagesFromPdf(pdfPath);
        console.log(`Total pages: ${numpages}`);
        
        // Split text into approximate pages
        const pageTexts = splitTextIntoPages(text, numpages);
        
        let processedPages = 0;
        let recipeCount = 0;

        for (let pageNum = startPage; pageNum <= endPage && pageNum <= numpages; pageNum++) {
            console.log(`Processing page ${pageNum}/${numpages}...`);
            
            try {
                const pageText = pageTexts[pageNum - 1] || '';
                
                if (!pageText.trim()) {
                    console.log(`- Skipped page ${pageNum} (empty)`);
                    processedPages++;
                    continue;
                }
                
                // Analyze text using AI
                const extraction = await analyzeTextContent(pageText, pageNum);
                
                if (extraction.isRecipe && (extraction.content || extraction.recipe)) {
                    console.log(`✓ Found recipe on page ${pageNum}: ${extraction.title || extraction.recipe?.title || 'Untitled'}`);
                    await saveRecipeAsJson(extraction, pageNum);
                    recipeCount++;
                } else {
                    console.log(`- Skipped page ${pageNum} (${extraction.pageType})`);
                }
                
                processedPages++;
                
                // Add delay to avoid rate limiting
                if (pageNum % 3 === 0) {
                    console.log("Taking a brief pause to avoid rate limiting...");
                    await sleep(2000);
                }
                
            } catch (error) {
                console.error(`Error processing page ${pageNum}:`, error);
            }
        }

        console.log(`\n✅ Complete! Processed ${processedPages} pages and found ${recipeCount} recipes`);
        console.log(`📁 Recipes saved to ./recipes/ directory`);
        
    } catch (error) {
        console.error("Error processing PDF:", error);
    }
}

async function main(): Promise<void> {
    const pdfPath = process.argv[2];
    const startPage = parseInt(process.argv[3]) || 400;
    const endPage = parseInt(process.argv[4]) || 410;
    
    if (!pdfPath) {
        console.error("Usage: bun run index.ts <path-to-pdf> [start-page] [end-page]");
        console.error("Example: bun run index.ts pizza-cook-book-434.pdf 400 410");
        process.exit(1);
    }
    
    if (!await fs.access(pdfPath).then(() => true).catch(() => false)) {
        console.error("Error: PDF file not found:", pdfPath);
        process.exit(1);
    }
    
    // Initialize database if available
    if (dbAvailable && ensurePgVectorExtension) {
        try {
            console.log("🔌 Initializing database connection...");
            await ensurePgVectorExtension();
            
            // Show current stats
            const stats = await getRecipeStats();
            console.log(`📊 Current database stats:`, stats);
            
            await processPdf(pdfPath, startPage, endPage);
            
            // Show updated stats
            const updatedStats = await getRecipeStats();
            console.log(`📊 Updated database stats:`, updatedStats);
            
        } catch {
            console.log("⚠️  Database not available, using JSON file saving only");
            await processPdf(pdfPath, startPage, endPage);
        }
    } else {
        // No database available, just process PDF
        await processPdf(pdfPath, startPage, endPage);
    }
}

main().catch(console.error);