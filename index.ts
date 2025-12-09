import OpenAI from "openai";
import { config } from "dotenv";
import fs from "fs/promises";
import path from "path";
import pdf from "pdf-parse";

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
    
    // Remove markdown code blocks if present
    cleaned = cleaned.replace(/^```json\s*\n?/i, '');
    cleaned = cleaned.replace(/\n```\s*$/i, '');
    
    // Remove any remaining ``` markers
    cleaned = cleaned.replace(/^```\s*\n?/i, '');
    cleaned = cleaned.replace(/\n```\s*$/i, '');
    
    // Remove any stray < or > characters that might be causing issues
    cleaned = cleaned.replace(/^[<>]/, '');
    cleaned = cleaned.replace(/[<>]$/, '');
    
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

IMPORTANT: Respond ONLY with a single valid JSON object. No code blocks, no markdown, no extra text. Format exactly like this:
{"isRecipe": true, "pageType": "recipe", "title": "Recipe Name", "content": "The complete recipe content with proper line breaks"}`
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
            console.error(`JSON parsing error for page ${pageNum}:`, error);
            console.error(`Raw content:`, content);
            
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

async function saveRecipeAsJson(recipe: any, pageNum: number): Promise<void> {
    const outputDir = "./recipes";
    
    // Ensure output directory exists
    await fs.mkdir(outputDir, { recursive: true });
    
    const title = recipe.title || `Recipe_Page_${pageNum}`;
    const fileName = sanitizeFileName(title);
    const filePath = path.join(outputDir, `${fileName}.json`);
    
    const recipeData = {
        title: recipe.title || `Recipe from Page ${pageNum}`,
        content: recipe.content,
        pageNumber: pageNum,
        extractedAt: new Date().toISOString()
    };
    
    await fs.writeFile(filePath, JSON.stringify(recipeData, null, 2));
    console.log(`💾 Saved recipe: ${fileName}.json`);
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
                
                if (extraction.isRecipe && extraction.content) {
                    console.log(`✓ Found recipe on page ${pageNum}: ${extraction.title || 'Untitled'}`);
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
    
    await processPdf(pdfPath, startPage, endPage);
}

main().catch(console.error);