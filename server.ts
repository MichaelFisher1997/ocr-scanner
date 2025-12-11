import { Hono } from 'hono';
import { cors } from 'hono/cors';
import fs from 'fs/promises';
import path from 'path';
import pdf from 'pdf-parse';
import OpenAI from 'openai';
import { nanoid } from 'nanoid';
import { config } from 'dotenv';
import { S3Client, PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand, GetObjectCommand } from '@aws-sdk/client-s3';

config();

// S3-compatible storage client (works with AWS S3, Backblaze B2, MinIO, etc.)
const s3Client = process.env.S3_ACCESS_KEY_ID ? new S3Client({
    endpoint: process.env.S3_ENDPOINT,
    region: process.env.S3_REGION || 'us-east-1',
    credentials: {
        accessKeyId: process.env.S3_ACCESS_KEY_ID,
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
    },
    forcePathStyle: true, // Required for most S3-compatible providers
}) : null;

const S3_BUCKET = process.env.S3_BUCKET || 'ocr-scanner-pdfs';

// Import database functions
import {
    ensurePgVectorExtension,
    saveRecipe,
    searchRecipesByText,
    searchRecipesBySimilarity,
    searchRecipesByTags,
    getAllRecipes,
    getRecipeById,
    getRecipeStats,
    getRecipeCount,
    getRecipesBySourcePdf,
    deleteRecipe,
    deleteRecipes,
    updateRecipe,
    resetDatabase,
    RecipeInput
} from './src/db/index.js';
import { generateEmbedding, prepareRecipeForEmbedding } from './src/db/embeddings.js';

const app = new Hono();

// Enable CORS for frontend
app.use('*', cors({
    origin: ['http://localhost:5173', 'http://localhost:3000', 'http://0.0.0.0:5173'],
    allowMethods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
    allowHeaders: ['Content-Type'],
}));

// OpenAI client
const openai = new OpenAI({
    apiKey: process.env.OPENAI_API_KEY!,
    baseURL: process.env.OPENAI_BASE_URL
});

// Initialize database on startup
let dbReady = false;
(async () => {
    try {
        await ensurePgVectorExtension();
        dbReady = true;
        console.log('✅ Database ready');
    } catch (error) {
        console.error('❌ Database initialization failed:', error);
    }
})();

// ===== PDF ENDPOINTS =====

// Helper to download PDF from S3
async function downloadPdfFromS3(s3Key: string): Promise<Buffer | null> {
    if (!s3Client) return null;

    try {
        const response = await s3Client.send(new GetObjectCommand({
            Bucket: S3_BUCKET,
            Key: s3Key,
        }));

        if (!response.Body) return null;

        // Convert stream to buffer
        const chunks: Uint8Array[] = [];
        for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
            chunks.push(chunk);
        }
        return Buffer.concat(chunks);
    } catch (error) {
        console.error(`Failed to download ${s3Key} from S3:`, error);
        return null;
    }
}

// Get list of PDFs from S3 bucket (fast - no downloads, with pagination)
app.get('/api/pdfs', async (c) => {
    if (!s3Client) {
        return c.json({ error: 'S3 not configured', pdfs: [] });
    }

    try {
        const allContents: any[] = [];
        let continuationToken: string | undefined;

        // Paginate through all results
        do {
            const response = await s3Client.send(new ListObjectsV2Command({
                Bucket: S3_BUCKET,
                Prefix: 'pdfs/',
                ContinuationToken: continuationToken,
                MaxKeys: 1000,
            }));

            console.log(`📦 Fetched ${response.Contents?.length || 0} objects, isTruncated: ${response.IsTruncated}`);

            if (response.Contents) {
                allContents.push(...response.Contents);
            }

            continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
        } while (continuationToken);

        console.log(`📦 Total objects found: ${allContents.length}`);

        // Just return S3 metadata - don't download PDFs to count pages
        const pdfInfo = allContents
            .filter(obj => obj.Key && obj.Key.endsWith('.pdf'))
            .map((obj) => ({
                name: obj.Key!.replace('pdfs/', ''),
                s3Key: obj.Key,
                size: obj.Size || 0,
                pageCount: 0, // Will be fetched on-demand when PDF is selected
                modified: obj.LastModified
            }));

        return c.json({ pdfs: pdfInfo, total: pdfInfo.length });
    } catch (error) {
        return c.json({ error: 'Failed to list PDFs from S3', details: String(error) }, 500);
    }
});

// Get PDF info from S3
app.get('/api/pdf/:filename', async (c) => {
    if (!s3Client) {
        return c.json({ error: 'S3 not configured' }, 500);
    }

    const filename = c.req.param('filename');
    const s3Key = `pdfs/${filename}`;

    try {
        const buffer = await downloadPdfFromS3(s3Key);
        if (!buffer) {
            return c.json({ error: 'PDF not found in S3' }, 404);
        }

        const data = await pdf(buffer);

        return c.json({
            name: filename,
            s3Key,
            pageCount: data.numpages,
            info: data.info
        });
    } catch (error) {
        return c.json({ error: 'Failed to read PDF', details: String(error) }, 500);
    }
});

// ===== UPLOAD ENDPOINTS =====

// Upload PDF to S3 only (no local storage)
app.post('/api/upload', async (c) => {
    if (!s3Client) {
        return c.json({ error: 'S3 storage not configured' }, 500);
    }

    try {
        const formData = await c.req.formData();
        const file = formData.get('file') as File | null;

        if (!file) {
            return c.json({ error: 'No file provided' }, 400);
        }

        if (!file.name.toLowerCase().endsWith('.pdf')) {
            return c.json({ error: 'Only PDF files are allowed' }, 400);
        }

        const buffer = Buffer.from(await file.arrayBuffer());
        // Use original filename (sanitized) - allows overwriting existing files
        const filename = file.name.replace(/[^a-zA-Z0-9.-]/g, '_');
        const s3Key = `pdfs/${filename}`;

        // Upload to S3
        await s3Client.send(new PutObjectCommand({
            Bucket: S3_BUCKET,
            Key: s3Key,
            Body: buffer,
            ContentType: 'application/pdf',
        }));
        console.log(`✅ Uploaded to S3: ${s3Key}`);

        // Get page count
        let pageCount = 0;
        try {
            const data = await pdf(buffer);
            pageCount = data.numpages;
        } catch {
            console.error('Could not read PDF page count');
        }

        return c.json({
            success: true,
            filename,
            s3Key,
            size: buffer.length,
            pageCount,
        });
    } catch (error) {
        console.error('Upload failed:', error);
        return c.json({ error: 'Upload failed', details: String(error) }, 500);
    }
});

// List PDFs from S3 bucket
app.get('/api/s3/pdfs', async (c) => {
    if (!s3Client) {
        return c.json({ error: 'S3 not configured', pdfs: [] });
    }

    try {
        const response = await s3Client.send(new ListObjectsV2Command({
            Bucket: S3_BUCKET,
            Prefix: 'pdfs/',
        }));

        const pdfs = (response.Contents || []).map(obj => ({
            key: obj.Key,
            name: obj.Key?.replace('pdfs/', ''),
            size: obj.Size,
            lastModified: obj.LastModified,
        }));

        return c.json({ pdfs });
    } catch (error) {
        console.error('Failed to list S3 objects:', error);
        return c.json({ error: 'Failed to list PDFs from S3', details: String(error) }, 500);
    }
});

// Clear all PDFs from S3 bucket and reset database
app.delete('/api/pdfs/clear', async (c) => {
    let s3Deleted = 0;
    const errors: string[] = [];

    // Delete from S3 (with pagination)
    if (s3Client) {
        try {
            let continuationToken: string | undefined;

            do {
                const listResponse = await s3Client.send(new ListObjectsV2Command({
                    Bucket: S3_BUCKET,
                    Prefix: 'pdfs/',
                    ContinuationToken: continuationToken,
                    MaxKeys: 1000,
                }));

                const objects = listResponse.Contents || [];
                if (objects.length > 0) {
                    await s3Client.send(new DeleteObjectsCommand({
                        Bucket: S3_BUCKET,
                        Delete: {
                            Objects: objects.map(obj => ({ Key: obj.Key! })),
                        },
                    }));
                    s3Deleted += objects.length;
                    console.log(`🗑️ Deleted ${objects.length} files from S3 (total: ${s3Deleted})`);
                }

                continuationToken = listResponse.IsTruncated ? listResponse.NextContinuationToken : undefined;
            } while (continuationToken);

            console.log(`🗑️ Total deleted from S3: ${s3Deleted}`);
        } catch (s3Error) {
            console.error('Failed to clear S3:', s3Error);
            errors.push(`S3: ${String(s3Error)}`);
        }
    } else {
        errors.push('S3 not configured');
    }

    // Reset the database
    let dbReset = false;
    try {
        await resetDatabase();
        dbReset = true;
        console.log('🗑️ Database reset');
    } catch (dbError) {
        console.error('Failed to reset database:', dbError);
        errors.push(`Database: ${String(dbError)}`);
    }

    return c.json({
        success: errors.length === 0,
        s3Deleted,
        dbReset,
        errors: errors.length > 0 ? errors : undefined,
    });
});


// ===== SCANNING JOBS =====

interface ScanJob {
    id: string;
    status: 'pending' | 'processing' | 'completed' | 'failed';
    total: number;
    current: number;
    results: any[];
    error?: string;
    message?: string;
}

const scanJobs = new Map<string, ScanJob>();

// Clean up old jobs periodically
setInterval(() => {
    if (scanJobs.size > 100) {
        // Simple cleanup: keep only last 20
        const keys = Array.from(scanJobs.keys()).slice(0, scanJobs.size - 20);
        keys.forEach(k => scanJobs.delete(k));
    }
}, 60000 * 5); // Every 5 mins

// ===== SCANNING ENDPOINTS =====

interface ScanRequest {
    s3Key: string;  // S3 key for the PDF (e.g., "pdfs/filename.pdf")
    pages: number[]; // Array of page numbers to scan
    concurrency?: number; // Number of pages to process in parallel (default: 5)
}

// Process a single page (extracted for parallel processing)
async function processPage(
    pageNum: number,
    pageTexts: string[],
    totalPages: number,
    s3Key: string
): Promise<any> {
    if (pageNum < 1 || pageNum > totalPages) {
        return { page: pageNum, error: 'Page out of range' };
    }

    const pageText = pageTexts[pageNum - 1] || '';

    if (!pageText.trim()) {
        return { page: pageNum, skipped: true, reason: 'Empty page' };
    }

    try {
        // Analyze with AI
        const extraction = await analyzeTextContent(pageText, pageNum);

        if (extraction.isRecipe && (extraction.content || extraction.recipe)) {
            // Save to database
            const recipeData = prepareRecipeData(extraction, pageNum, s3Key.replace('pdfs/', ''));

            // Generate embedding
            try {
                const embedText = prepareRecipeForEmbedding(recipeData);
                recipeData.embedding = await generateEmbedding(embedText);
            } catch (e) {
                console.error('Failed to generate embedding for scanned recipe:', e);
            }

            await saveRecipe(recipeData);

            return {
                page: pageNum,
                success: true,
                recipe: {
                    id: recipeData.id,
                    title: recipeData.title,
                    tags: recipeData.tags
                }
            };
        } else {
            return {
                page: pageNum,
                skipped: true,
                reason: 'Not a recipe',
                pageType: extraction.pageType
            };
        }
    } catch (err) {
        console.error(`Error processing page ${pageNum}:`, err);
        return { page: pageNum, error: 'Processing failed', details: String(err) };
    }
}

// Start a scan job with parallel processing
app.post('/api/scan', async (c) => {
    if (!s3Client) {
        return c.json({ error: 'S3 not configured' }, 500);
    }

    const body = await c.req.json<ScanRequest>();
    const { s3Key, pages, concurrency = 5 } = body;

    if (!s3Key || !pages || pages.length === 0) {
        return c.json({ error: 'Missing s3Key or pages' }, 400);
    }

    // Limit concurrency to reasonable bounds
    const parallelLimit = Math.min(Math.max(1, concurrency), 10);

    const jobId = nanoid();
    const job: ScanJob = {
        id: jobId,
        status: 'pending',
        total: pages.length,
        current: 0,
        results: [],
        message: 'Initializing scan...'
    };
    scanJobs.set(jobId, job);

    // Process in background with parallel execution
    (async () => {
        try {
            job.status = 'processing';
            job.message = 'Downloading PDF from S3...';

            // Download PDF from S3
            const buffer = await downloadPdfFromS3(s3Key);
            if (!buffer) {
                job.status = 'failed';
                job.error = 'Failed to download PDF from S3';
                return;
            }

            const data = await pdf(buffer);

            job.message = 'Processing text...';
            // Split text into approximate pages
            const pageTexts = splitTextIntoPages(data.text, data.numpages);

            // Process pages in parallel batches
            job.message = `Scanning ${pages.length} pages (${parallelLimit} at a time)...`;

            const results: any[] = [];

            // Process in batches for controlled parallelism
            for (let i = 0; i < pages.length; i += parallelLimit) {
                const batch = pages.slice(i, i + parallelLimit);
                job.message = `Scanning pages ${batch.join(', ')}...`;

                // Process batch in parallel
                const batchPromises = batch.map(pageNum =>
                    processPage(pageNum, pageTexts, data.numpages, s3Key)
                );

                const batchResults = await Promise.all(batchPromises);

                // Add results and update progress
                for (const result of batchResults) {
                    results.push(result);
                    job.current = results.length;
                    job.results = [...results]; // Update results as we go
                }
            }

            job.results = results;
            job.status = 'completed';
            job.message = 'Scan completed';
            console.log(`✅ Scan completed: ${results.filter(r => r.success).length} recipes found from ${pages.length} pages`);
        } catch (error) {
            console.error('Scan job failed:', error);
            job.status = 'failed';
            job.error = String(error);
            job.message = 'Scan failed';
        }
    })();

    return c.json({ jobId });
});

// Get job status
app.get('/api/scan/status/:id', (c) => {
    const id = c.req.param('id');
    const job = scanJobs.get(id);

    if (!job) {
        return c.json({ error: 'Job not found' }, 404);
    }

    return c.json(job);
});

// ===== RECIPE CRUD ENDPOINTS =====

// Get all recipes
app.get('/api/recipes', async (c) => {
    const limit = parseInt(c.req.query('limit') || '50');
    const offset = parseInt(c.req.query('offset') || '0');

    try {
        const recipes = await getAllRecipes(limit, offset);
        const stats = await getRecipeStats();
        return c.json({ recipes, stats });
    } catch (error) {
        return c.json({ error: 'Failed to fetch recipes', details: String(error) }, 500);
    }
});

// Get single recipe
app.get('/api/recipes/:id', async (c) => {
    const id = c.req.param('id');

    try {
        const recipe = await getRecipeById(id);
        if (!recipe) {
            return c.json({ error: 'Recipe not found' }, 404);
        }
        return c.json({ recipe });
    } catch (error) {
        return c.json({ error: 'Failed to fetch recipe', details: String(error) }, 500);
    }
});

// Create new recipe
app.post('/api/recipes', async (c) => {
    const body = await c.req.json();

    try {
        const recipeData: RecipeInput = {
            id: nanoid(),
            title: body.title,
            description: body.description,
            ingredients: body.ingredients || [],
            instructions: body.instructions || [],
            tags: body.tags || [],
            pageNumber: body.pageNumber,
            sourcePdf: body.sourcePdf,
            extractedAt: new Date()
        };

        // Generate embedding
        try {
            const embedText = prepareRecipeForEmbedding(recipeData);
            recipeData.embedding = await generateEmbedding(embedText);
        } catch (e) {
            console.error('Failed to generate embedding for new recipe:', e);
        }

        await saveRecipe(recipeData);
        return c.json({ success: true, recipe: recipeData });
    } catch (error) {
        return c.json({ error: 'Failed to create recipe', details: String(error) }, 500);
    }
});

// Update recipe
app.put('/api/recipes/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json();

    try {
        const recipeData: RecipeInput = {
            id,
            title: body.title,
            description: body.description,
            ingredients: body.ingredients || [],
            instructions: body.instructions || [],
            tags: body.tags || [],
            pageNumber: body.pageNumber,
            sourcePdf: body.sourcePdf,
            extractedAt: body.extractedAt ? new Date(body.extractedAt) : undefined
        };

        // Generate embedding
        try {
            const embedText = prepareRecipeForEmbedding(recipeData);
            recipeData.embedding = await generateEmbedding(embedText);
        } catch (e) {
            console.error('Failed to generate embedding for updated recipe:', e);
        }

        await saveRecipe(recipeData);
        return c.json({ success: true, recipe: recipeData });
    } catch (error) {
        return c.json({ error: 'Failed to update recipe', details: String(error) }, 500);
    }
});

// Delete recipe
app.delete('/api/recipes/:id', async (c) => {
    const id = c.req.param('id');
    const success = await deleteRecipe(id);

    if (success) {
        return c.json({ success: true });
    } else {
        return c.json({ error: 'Failed to delete recipe' }, 500);
    }
});

// Partial update recipe (PATCH)
app.patch('/api/recipes/:id', async (c) => {
    const id = c.req.param('id');
    const body = await c.req.json();

    try {
        const success = await updateRecipe(id, body);
        if (success) {
            const updated = await getRecipeById(id);
            return c.json({ success: true, recipe: updated });
        } else {
            return c.json({ error: 'Failed to update recipe' }, 500);
        }
    } catch (error) {
        return c.json({ error: 'Failed to update recipe', details: String(error) }, 500);
    }
});

// Bulk delete recipes
app.post('/api/recipes/bulk-delete', async (c) => {
    const body = await c.req.json();
    const ids: string[] = body.ids || [];

    if (ids.length === 0) {
        return c.json({ error: 'No IDs provided' }, 400);
    }

    const deleted = await deleteRecipes(ids);
    return c.json({ success: true, deleted });
});

// Get recipes by source PDF
app.get('/api/recipes/by-pdf/:filename', async (c) => {
    const filename = c.req.param('filename');
    const recipes = await getRecipesBySourcePdf(filename);
    return c.json({ recipes });
});

// Search recipes by tags
app.get('/api/recipes/by-tags', async (c) => {
    const tagsParam = c.req.query('tags') || '';
    const tags = tagsParam.split(',').map(t => t.trim()).filter(Boolean);
    const limit = parseInt(c.req.query('limit') || '50');

    if (tags.length === 0) {
        return c.json({ error: 'No tags provided' }, 400);
    }

    const recipes = await searchRecipesByTags(tags, limit);
    return c.json({ recipes });
});

// Get recipe count
app.get('/api/recipes/count', async (c) => {
    const count = await getRecipeCount();
    return c.json({ count });
});

// Nuke database (Reset)
app.delete('/api/nuke', async (c) => {
    const success = await resetDatabase();
    if (success) {
        return c.json({ success: true, message: 'Database reset successfully' });
    } else {
        return c.json({ error: 'Failed to reset database' }, 500);
    }
});

// ===== SEARCH ENDPOINTS =====

app.get('/api/search', async (c) => {
    const query = c.req.query('q') || '';
    const type = c.req.query('type') || 'text'; // 'text' or 'vector'
    const limit = parseInt(c.req.query('limit') || '20');

    if (!query) {
        return c.json({ error: 'Missing query parameter' }, 400);
    }

    try {
        let results;

        if (type === 'vector') {
            const embedding = await generateEmbedding(query);
            results = await searchRecipesBySimilarity(embedding, limit);
        } else {
            results = await searchRecipesByText(query, limit);
        }

        return c.json({ results: results.rows, query, type });
    } catch (error) {
        return c.json({ error: 'Search failed', details: String(error) }, 500);
    }
});

// ===== STATS ENDPOINT =====

app.get('/api/stats', async (c) => {
    try {
        const stats = await getRecipeStats();

        // Also get S3 PDF count
        let s3PdfCount = 0;
        if (s3Client) {
            try {
                let continuationToken: string | undefined;
                do {
                    const response = await s3Client.send(new ListObjectsV2Command({
                        Bucket: S3_BUCKET,
                        Prefix: 'pdfs/',
                        ContinuationToken: continuationToken,
                        MaxKeys: 1000,
                    }));
                    s3PdfCount += (response.Contents || []).filter(obj => obj.Key?.endsWith('.pdf')).length;
                    continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
                } while (continuationToken);
            } catch (e) {
                console.error('Failed to count S3 PDFs:', e);
            }
        }

        return c.json({ stats, s3PdfCount, dbReady });
    } catch (error) {
        return c.json({ error: 'Failed to get stats', details: String(error) }, 500);
    }
});

// ===== HELPER FUNCTIONS =====

function splitTextIntoPages(text: string, numPages: number): string[] {
    const lines = text.split('\n');
    const pages: string[] = [];
    let currentPage = '';

    for (const line of lines) {
        if (line.match(/^\d+\s*$/i) ||
            line.toLowerCase().includes('page') ||
            currentPage.length > 1500) {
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

    while (pages.length < numPages) {
        pages.push('');
    }

    return pages.slice(0, numPages);
}

function cleanJsonResponse(content: string): string {
    let cleaned = content.trim();
    cleaned = cleaned.replace(/^<\|begin_of_box\|>\s*/i, '');
    cleaned = cleaned.replace(/\s*<\|end_of_box\|>$/i, '');
    cleaned = cleaned.replace(/^```json\s*\n?/i, '');
    cleaned = cleaned.replace(/\n```\s*$/i, '');
    cleaned = cleaned.replace(/^```\s*\n?/i, '');
    cleaned = cleaned.replace(/\n```\s*$/i, '');
    cleaned = cleaned.replace(/^[<>]/, '');
    cleaned = cleaned.replace(/[<>]$/, '');

    const jsonStart = cleaned.indexOf('{');
    if (jsonStart > 0) {
        cleaned = cleaned.substring(jsonStart);
    }

    cleaned = cleaned.replace(/^[^\x20-\x7E]*{/, '{');
    return cleaned.trim();
}

interface RecipeExtraction {
    isRecipe: boolean;
    title?: string;
    content?: any;
    pageType?: string;
    recipe?: any;
}

async function analyzeTextContent(text: string, pageNum: number): Promise<RecipeExtraction> {
    try {
        const response = await openai.chat.completions.create({
            model: process.env.OPENAI_MODEL!,
            messages: [
                {
                    role: "system",
                    content: `You are analyzing pages from a recipe book. For each page of text, determine:
1. Is this a recipe page? (contains ingredients, instructions, cooking times, etc.)
2. If it's a recipe, extract the complete recipe content and format it nicely
3. If it's not a recipe, identify what type of page it is
4. IMPORTANT: Write a short, appetizing 'description' (1-2 sentences) summarizing the dish.

IMPORTANT: Respond ONLY with a single valid JSON object. Start your response immediately with {. For recipes, use this exact structure:
{"isRecipe": true, "pageType": "recipe", "recipe": {"id": "recipe_slug", "title": "Recipe Name", "description": "Appetizing description...", "ingredients": [{"name": "ingredient", "quantity": 1, "unit": "cup"}], "instructions": [{"step": 1, "text": "instruction"}], "tags": ["tag"], "source": {"extractedAt": "${new Date().toISOString()}"}}}`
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
            return JSON.parse(cleanedContent);
        } catch {
            // Fallback
            const hasRecipeKeywords = text.toLowerCase().includes('ingredients') ||
                text.toLowerCase().includes('instructions');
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

function prepareRecipeData(extraction: RecipeExtraction, pageNum: number, sourcePdf: string): RecipeInput {
    const recipe = extraction.recipe || extraction.content || {};

    return {
        id: nanoid(),
        title: extraction.title || recipe.title || `Recipe from Page ${pageNum}`,
        description: recipe.description || null,
        pageNumber: pageNum,
        ingredients: recipe.ingredients || [],
        instructions: recipe.instructions || [],
        tags: recipe.tags || [],
        sourcePdf,
        extractedAt: new Date()
    };
}

// Start server
const port = parseInt(process.env.PORT || '3002');

console.log(`🚀 OCR Scanner API running on http://localhost:${port}`);

export default {
    port,
    fetch: app.fetch
};
