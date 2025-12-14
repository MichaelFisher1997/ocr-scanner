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
    savePageScan,
    getPageScans,
    getPageScanSummary,
    getPagesByType,
    RecipeInput,
    PageScanInput,
    PageType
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
async function downloadPdfFromS3(s3Key: string, timeoutMs = 60000): Promise<Buffer | null> {
    if (!s3Client) return null;

    try {
        // Create abort controller for timeout
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutMs);

        console.log(`📥 Downloading ${s3Key} from S3 (timeout: ${timeoutMs / 1000}s)...`);
        const startTime = Date.now();

        const response = await s3Client.send(new GetObjectCommand({
            Bucket: S3_BUCKET,
            Key: s3Key,
        }), { abortSignal: controller.signal });

        clearTimeout(timeout);

        if (!response.Body) return null;

        // Convert stream to buffer
        const chunks: Uint8Array[] = [];
        for await (const chunk of response.Body as AsyncIterable<Uint8Array>) {
            chunks.push(chunk);
        }

        const duration = ((Date.now() - startTime) / 1000).toFixed(1);
        const sizeMB = (Buffer.concat(chunks).length / 1024 / 1024).toFixed(1);
        console.log(`📥 Downloaded ${s3Key} (${sizeMB}MB in ${duration}s)`);

        return Buffer.concat(chunks);
    } catch (error: any) {
        if (error.name === 'AbortError') {
            console.error(`⏰ TIMEOUT downloading ${s3Key} after ${timeoutMs / 1000}s`);
        } else {
            console.error(`Failed to download ${s3Key} from S3:`, error);
        }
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
    s3Key?: string;
    filename?: string;
    createdAt: Date;
    completedAt?: Date;
}

const scanJobs = new Map<string, ScanJob>();

// Clean up old jobs periodically (keep completed jobs for 1 hour)
setInterval(() => {
    const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000);
    for (const [key, job] of scanJobs.entries()) {
        if (job.completedAt && job.completedAt < oneHourAgo) {
            scanJobs.delete(key);
        }
    }
    // Also limit total jobs to 100
    if (scanJobs.size > 100) {
        const keys = Array.from(scanJobs.keys()).slice(0, scanJobs.size - 20);
        keys.forEach(k => scanJobs.delete(k));
    }
}, 60000 * 5); // Every 5 mins

// List all scan jobs
app.get('/api/scan/jobs', async (c) => {
    const jobs = Array.from(scanJobs.values())
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(job => ({
            id: job.id,
            status: job.status,
            total: job.total,
            current: job.current,
            message: job.message,
            filename: job.filename,
            createdAt: job.createdAt,
            completedAt: job.completedAt,
            resultCount: job.results.length,
            error: job.error
        }));
    return c.json({ jobs });
});

// Cancel all jobs
app.delete('/api/scan/jobs', async (c) => {
    const activeJobs = Array.from(scanJobs.values()).filter(j => j.status === 'pending' || j.status === 'processing');
    let cancelledCount = 0;

    for (const job of activeJobs) {
        job.status = 'failed';
        job.error = 'Cancelled by user';
        job.completedAt = new Date();
        cancelledCount++;
    }

    console.log(`Cancelled ${cancelledCount} active jobs`);
    return c.json({ success: true, cancelledCount });
});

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
    const startTime = Date.now();
    const logPrefix = `[Page ${pageNum}/${totalPages}]`;
    const sourcePdf = s3Key.replace('pdfs/', '');

    // Helper to map AI pageType to our PageType
    const mapPageType = (aiType: string | undefined): PageType => {
        if (!aiType) return 'other';
        const normalized = aiType.toLowerCase();
        if (normalized === 'recipe') return 'recipe';
        if (normalized === 'cover' || normalized === 'title') return 'cover';
        if (normalized === 'toc' || normalized === 'table_of_contents' || normalized === 'contents') return 'toc';
        if (normalized === 'photo' || normalized === 'image') return 'photo';
        if (normalized === 'intro' || normalized === 'introduction' || normalized === 'preface') return 'intro';
        if (normalized === 'index') return 'index';
        if (normalized === 'blank' || normalized === 'empty') return 'blank';
        return 'other';
    };

    if (pageNum < 1 || pageNum > totalPages) {
        console.log(`${logPrefix} ❌ Out of range`);
        return { page: pageNum, error: 'Page out of range' };
    }

    const pageText = pageTexts[pageNum - 1] || '';

    if (!pageText.trim()) {
        console.log(`${logPrefix} ⏭️ Empty page (no text)`);
        // Save as blank page
        await savePageScan({
            id: nanoid(),
            sourcePdf,
            pageNumber: pageNum,
            pageType: 'blank'
        });
        return { page: pageNum, skipped: true, reason: 'Empty page', pageType: 'blank' };
    }

    console.log(`${logPrefix} 🔄 Processing (${pageText.length} chars)...`);

    try {
        // Analyze with AI
        const extraction = await analyzeTextContent(pageText, pageNum);
        const aiTime = Date.now() - startTime;

        if (extraction.isRecipe && (extraction.content || extraction.recipe)) {
            // Save to database
            const recipeData = prepareRecipeData(extraction, pageNum, sourcePdf);

            // Generate embedding
            try {
                const embedText = prepareRecipeForEmbedding(recipeData);
                recipeData.embedding = await generateEmbedding(embedText);
            } catch (e) {
                console.log(`${logPrefix} ⚠️ Embedding failed (recipe still saved)`);
            }

            await saveRecipe(recipeData);

            // Save page scan as recipe
            await savePageScan({
                id: nanoid(),
                sourcePdf,
                pageNumber: pageNum,
                pageType: 'recipe',
                recipeId: recipeData.id
            });

            const totalTime = Date.now() - startTime;

            console.log(`${logPrefix} ✅ Recipe: "${recipeData.title}" → ${recipeData.sourcePdf} (${totalTime}ms)`);

            return {
                page: pageNum,
                success: true,
                pageType: 'recipe',
                recipe: {
                    id: recipeData.id,
                    title: recipeData.title,
                    tags: recipeData.tags
                }
            };
        } else {
            // Save non-recipe page with its type
            const pageType = mapPageType(extraction.pageType);
            await savePageScan({
                id: nanoid(),
                sourcePdf,
                pageNumber: pageNum,
                pageType
            });

            console.log(`${logPrefix} ⏭️ ${pageType} (${extraction.pageType || 'unknown'}) - ${aiTime}ms`);
            return {
                page: pageNum,
                skipped: true,
                reason: 'Not a recipe',
                pageType
            };
        }
    } catch (err: any) {
        const errorTime = Date.now() - startTime;
        const errorMsg = err?.message || String(err);
        const isRateLimit = err?.status === 429 || errorMsg.includes('429') || errorMsg.includes('rate');

        // Save as error
        await savePageScan({
            id: nanoid(),
            sourcePdf,
            pageNumber: pageNum,
            pageType: 'error',
            errorMessage: errorMsg.substring(0, 500)
        });

        console.error(`${logPrefix} ❌ ${isRateLimit ? 'RATE LIMITED' : 'ERROR'} after ${errorTime}ms: ${errorMsg.substring(0, 100)}`);

        return {
            page: pageNum,
            error: isRateLimit ? 'Rate limited' : 'Processing failed',
            pageType: 'error',
            details: errorMsg.substring(0, 200)
        };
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
    const parallelLimit = Math.min(Math.max(1, concurrency), 100);

    const jobId = nanoid();
    const filename = s3Key.replace('pdfs/', '');
    const job: ScanJob = {
        id: jobId,
        status: 'pending',
        total: pages.length,
        current: 0,
        results: [],
        message: 'Initializing scan...',
        s3Key,
        filename,
        createdAt: new Date()
    };
    scanJobs.set(jobId, job);

    console.log(`\n📥 NEW SCAN JOB: ${jobId}`);
    console.log(`   PDF: ${filename}`);
    console.log(`   S3 Key: ${s3Key}`);
    console.log(`   Pages: ${pages.length} pages to scan`);
    console.log(`   Concurrency: ${parallelLimit} workers`);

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

            job.message = 'Extracting text per page...';

            // Extract text per page using pdf-parse with custom render
            const pageTexts: string[] = [];

            // Use pdf-parse with custom page render to get text per page
            await pdf(buffer, {
                pagerender: (pageData: any) => {
                    return pageData.getTextContent().then((textContent: any) => {
                        const text = textContent.items
                            .map((item: any) => item.str)
                            .join(' ');
                        pageTexts.push(text);
                        return text;
                    });
                }
            });

            // Fallback if custom render didn't work
            if (pageTexts.length === 0) {
                console.log('Using fallback text splitting...');
                const fallbackTexts = splitTextIntoPages(data.text, data.numpages);
                pageTexts.push(...fallbackTexts);
            }

            console.log(`Extracted text from ${pageTexts.length} pages (PDF has ${data.numpages} pages)`);

            // Process pages with concurrent worker pool (sliding window, not batches)
            const scanStartTime = Date.now();
            console.log(`\n🚀 Starting scan: ${pages.length} pages with ${parallelLimit} concurrent workers`);
            job.message = `Scanning ${pages.length} pages (${parallelLimit} workers)...`;

            const results: any[] = [];
            const pageQueue = [...pages]; // Queue of pages to process
            let completed = 0;
            let successCount = 0;
            let errorCount = 0;
            let skippedCount = 0;

            // Worker function that processes pages from the queue
            const processNextPage = async (workerId: number): Promise<void> => {
                while (pageQueue.length > 0) {
                    const pageNum = pageQueue.shift();
                    if (pageNum === undefined) break;

                    try {
                        const result = await processPage(pageNum, pageTexts, data.numpages, s3Key);
                        results.push(result);
                        completed++;

                        if (result.success) successCount++;
                        else if (result.error) errorCount++;
                        else if (result.skipped) skippedCount++;

                        job.current = completed;
                        job.results = [...results];
                        job.message = `Scanned ${completed}/${pages.length} (✅${successCount} ⏭️${skippedCount} ❌${errorCount})`;
                    } catch (err) {
                        console.error(`Worker ${workerId} error on page ${pageNum}:`, err);
                        results.push({ page: pageNum, error: String(err) });
                        completed++;
                        errorCount++;
                        job.current = completed;
                    }
                }
            };

            // Start N concurrent workers
            const workers: Promise<void>[] = [];
            const workerCount = Math.min(parallelLimit, pages.length);
            console.log(`Starting ${workerCount} workers...`);

            for (let i = 0; i < workerCount; i++) {
                workers.push(processNextPage(i + 1));
            }

            // Wait for all workers to complete
            await Promise.all(workers);

            const scanDuration = ((Date.now() - scanStartTime) / 1000).toFixed(1);

            // Final summary
            console.log(`\n${'='.repeat(50)}`);
            console.log(`📊 SCAN COMPLETE - ${job.filename}`);
            console.log(`${'='.repeat(50)}`);
            console.log(`   ⏱️  Duration: ${scanDuration}s`);
            console.log(`   📄 Pages scanned: ${pages.length}`);
            console.log(`   ✅ Recipes found: ${successCount}`);
            console.log(`   ⏭️  Skipped (not recipes): ${skippedCount}`);
            console.log(`   ❌ Errors: ${errorCount}`);
            console.log(`${'='.repeat(50)}\n`);

            job.results = results;
            job.status = 'completed';
            job.message = `Done: ${successCount} recipes found`;
            job.completedAt = new Date();
        } catch (error: any) {
            console.error('❌ Scan job failed:', error?.message || error);
            job.status = 'failed';
            job.error = error?.message || String(error);
            job.message = 'Scan failed';
            job.completedAt = new Date();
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

// Get scanned page numbers for a PDF (for skip-existing feature)
app.get('/api/recipes/pages/:filename', async (c) => {
    const filename = c.req.param('filename');
    const recipes = await getRecipesBySourcePdf(filename);
    const pageNumbers = recipes
        .map(r => r.pageNumber)
        .filter((p): p is number => p !== null && p !== undefined)
        .sort((a, b) => a - b);
    return c.json({
        filename,
        pageNumbers,
        count: pageNumbers.length
    });
});

// Get all page scans for a PDF (detailed page types)
app.get('/api/page-scans/:filename', async (c) => {
    const filename = c.req.param('filename');
    const scans = await getPageScans(filename);
    return c.json({ filename, scans });
});

// Get page scan summary for a PDF (count by type)
app.get('/api/page-scans/:filename/summary', async (c) => {
    const filename = c.req.param('filename');
    const summary = await getPageScanSummary(filename);
    return c.json({ filename, summary });
});

// Get pages of a specific type for a PDF (for rescanning errors)
app.get('/api/page-scans/:filename/by-type/:type', async (c) => {
    const filename = c.req.param('filename');
    const pageType = c.req.param('type') as PageType;
    const pages = await getPagesByType(filename, pageType);
    return c.json({ filename, pageType, pages, count: pages.length });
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
    error?: string;
}

async function analyzeTextContent(text: string, pageNum: number, retries = 3): Promise<RecipeExtraction> {
    for (let attempt = 1; attempt <= retries; attempt++) {
        try {
            const response = await openai.chat.completions.create({
                model: process.env.OPENAI_MODEL!,
                messages: [
                    {
                        role: "system",
                        content: `You are analyzing pages from a recipe book and extracting recipes. Your job is to:

1. DETERMINE if this is a recipe page (has ingredients, instructions, food name, etc.)
2. If it's a recipe, EXTRACT and IMPROVE the content:
   - Clean title (no extra numbers or artifacts)
   - Write a SHORT appetizing description (1-2 sentences)
   - Parse ingredients with quantity, unit, name (standardize units like "cup", "tbsp", etc.)
   - REWRITE instructions to be clear and well-formatted:
     * Remove duplicate numbering (e.g., "1.1." → "1.")
     * Fix OCR artifacts and weird spacing
     * Split run-on sentences into clear steps
     * Make each step actionable and clear
   - Add relevant tags (cuisine, diet, meal type, main ingredient)
   - SANITY CHECK: If something looks wrong, fix it (impossible quantities, nonsense text, etc.)

3. If NOT a recipe, identify the page type (toc, intro, photo, etc.)

RESPOND ONLY with valid JSON starting with {. Use this structure for recipes:
{"isRecipe": true, "pageType": "recipe", "recipe": {"id": "recipe-slug", "title": "Clean Recipe Name", "description": "Appetizing 1-2 sentence description", "ingredients": [{"name": "ingredient", "quantity": 1, "unit": "cup"}], "instructions": [{"step": 1, "text": "Clear instruction without duplicate numbers"}], "tags": ["tag1", "tag2"]}}`
                    },
                    {
                        role: "user",
                        content: `Extract and improve the recipe from page ${pageNum}:\n\n${text.substring(0, 2500)}`
                    }
                ],
                max_tokens: 1500
            });

            const content = response.choices[0].message.content;
            if (!content) {
                return { isRecipe: false, pageType: 'other' };
            }

            try {
                const cleanedContent = cleanJsonResponse(content);
                return JSON.parse(cleanedContent);
            } catch {
                // Fallback: check for recipe keywords
                const hasRecipeKeywords = text.toLowerCase().includes('ingredients') ||
                    text.toLowerCase().includes('instructions') ||
                    text.toLowerCase().includes('directions') ||
                    (text.toLowerCase().includes('cup') && text.toLowerCase().includes('tablespoon'));
                return {
                    isRecipe: hasRecipeKeywords,
                    pageType: hasRecipeKeywords ? 'recipe' : 'other',
                    content: content
                };
            }
        } catch (error: any) {
            // Retry on rate limit (429)
            if (error.status === 429 && attempt < retries) {
                const delay = Math.pow(2, attempt) * 1000; // Exponential backoff: 2s, 4s, 8s
                console.log(`Rate limited on page ${pageNum}, retrying in ${delay}ms (attempt ${attempt}/${retries})`);
                await new Promise(resolve => setTimeout(resolve, delay));
                continue;
            }
            console.error(`Error analyzing page ${pageNum}:`, error);
            return { isRecipe: false, pageType: 'error', error: String(error) };
        }
    }
    return { isRecipe: false, pageType: 'error' };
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
