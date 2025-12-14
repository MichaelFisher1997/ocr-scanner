import { useState, useEffect } from 'react'
import { API_BASE } from '../config'

interface PdfFile {
    name: string
    s3Key: string
    size: number
    pageCount: number
    modified: string
    selected?: boolean
    status?: 'pending' | 'scanning' | 'completed' | 'failed'
    jobId?: string
    recipesFound?: number
    pagesScanned?: number
    error?: string
}

interface BatchJob {
    pdfName: string
    jobId: string
    status: 'pending' | 'processing' | 'completed' | 'failed'
    current: number
    total: number
    resultCount: number
}

export default function BatchScan() {
    const [pdfs, setPdfs] = useState<PdfFile[]>([])
    const [loading, setLoading] = useState(true)
    const [scanning, setScanning] = useState(false)
    const [currentPdf, setCurrentPdf] = useState<string | null>(null)
    const [batchProgress, setBatchProgress] = useState({ current: 0, total: 0 })
    const [concurrency, setConcurrency] = useState(5)
    const [completedCount, setCompletedCount] = useState(0)
    const [totalRecipes, setTotalRecipes] = useState(0)
    // scanMode: 'all' = scan all pages, 'skip-recipes' = skip pages with recipes, 'skip-all' = skip all scanned pages
    const [scanMode, setScanMode] = useState<'all' | 'skip-recipes' | 'skip-all'>('skip-recipes')

    useEffect(() => {
        fetchPdfs()
    }, [])

    const fetchPdfs = async () => {
        setLoading(true)
        try {
            const res = await fetch(`${API_BASE}/api/pdfs`)
            const data = await res.json()
            setPdfs((data.pdfs || []).map((pdf: PdfFile) => ({ ...pdf, selected: false, status: undefined })))
        } catch (error) {
            console.error('Failed to fetch PDFs:', error)
        } finally {
            setLoading(false)
        }
    }

    const toggleSelect = (s3Key: string) => {
        setPdfs(prev => prev.map(pdf =>
            pdf.s3Key === s3Key ? { ...pdf, selected: !pdf.selected } : pdf
        ))
    }

    const selectAll = () => {
        setPdfs(prev => prev.map(pdf => ({ ...pdf, selected: true })))
    }

    const selectNone = () => {
        setPdfs(prev => prev.map(pdf => ({ ...pdf, selected: false })))
    }

    const selectedPdfs = pdfs.filter(pdf => pdf.selected)

    const fetchPageCount = async (pdf: PdfFile): Promise<number> => {
        if (pdf.pageCount > 0) return pdf.pageCount
        try {
            const res = await fetch(`${API_BASE}/api/pdf/${encodeURIComponent(pdf.name)}`)
            const data = await res.json()
            return data.pageCount || 0
        } catch {
            return 0
        }
    }

    const pollJobStatus = async (jobId: string): Promise<BatchJob> => {
        const res = await fetch(`${API_BASE}/api/scan/status/${jobId}`)
        const data = await res.json()
        return {
            pdfName: '',
            jobId,
            status: data.status,
            current: data.current,
            total: data.total,
            resultCount: data.results?.filter((r: any) => r.success).length || 0
        }
    }

    const startBatchScan = async () => {
        // Capture selected PDFs at the start (before any state updates)
        const pdfsToScan = pdfs.filter(pdf => pdf.selected)

        if (pdfsToScan.length === 0) return

        console.log(`[Batch] Starting batch scan of ${pdfsToScan.length} PDFs:`)
        pdfsToScan.forEach((p, i) => console.log(`  ${i + 1}. ${p.name}`))

        setScanning(true)
        setCompletedCount(0)
        setTotalRecipes(0)
        setBatchProgress({ current: 0, total: pdfsToScan.length })

        // Reset all selected PDFs to pending
        setPdfs(prev => prev.map(pdf =>
            pdf.selected ? { ...pdf, status: 'pending', recipesFound: 0, pagesScanned: 0 } : pdf
        ))

        // Process PDFs one at a time (sequential)
        for (let i = 0; i < pdfsToScan.length; i++) {
            const pdf = pdfsToScan[i]
            console.log(`[Batch] Starting PDF ${i + 1}/${pdfsToScan.length}: ${pdf.name}`)

            setCurrentPdf(pdf.name)
            setBatchProgress({ current: i + 1, total: pdfsToScan.length })

            // Update status to scanning
            setPdfs(prev => prev.map(p =>
                p.s3Key === pdf.s3Key ? { ...p, status: 'scanning' } : p
            ))

            try {
                // Get page count
                const pageCount = await fetchPageCount(pdf)
                console.log(`[Batch] ${pdf.name}: ${pageCount} pages`)

                if (pageCount === 0) {
                    setPdfs(prev => prev.map(p =>
                        p.s3Key === pdf.s3Key ? { ...p, status: 'failed', error: 'Could not get page count' } : p
                    ))
                    continue
                }

                // Determine which pages to scan based on scanMode
                let pagesToScan = Array.from({ length: pageCount }, (_, idx) => idx + 1)

                if (scanMode !== 'all') {
                    try {
                        // Fetch pages that already have recipes
                        const recipePagesRes = await fetch(`${API_BASE}/api/recipes/pages/${encodeURIComponent(pdf.name)}`)
                        const recipePagesData = await recipePagesRes.json()
                        const recipePages = new Set<number>(recipePagesData.pageNumbers || [])

                        if (scanMode === 'skip-recipes') {
                            // Skip only pages that have recipes, rescan everything else
                            if (recipePages.size > 0) {
                                pagesToScan = pagesToScan.filter(p => !recipePages.has(p))
                                console.log(`[Batch] ${pdf.name}: Skipping ${recipePages.size} pages with recipes, ${pagesToScan.length} remaining to scan`)
                            }
                        } else if (scanMode === 'skip-all') {
                            // Skip all previously scanned pages (via page_scans table)
                            const scannedPagesRes = await fetch(`${API_BASE}/api/page-scans/${encodeURIComponent(pdf.name)}`)
                            const scannedPagesData = await scannedPagesRes.json()
                            const scannedPages = new Set<number>((scannedPagesData.scans || []).map((s: any) => s.pageNumber))

                            if (scannedPages.size > 0) {
                                pagesToScan = pagesToScan.filter(p => !scannedPages.has(p))
                                console.log(`[Batch] ${pdf.name}: Skipping ${scannedPages.size} already-scanned pages, ${pagesToScan.length} remaining`)
                            }
                        }

                        // If no pages left to scan, mark as complete and skip
                        if (pagesToScan.length === 0) {
                            console.log(`[Batch] ${pdf.name}: Nothing to scan, skipping`)
                            setPdfs(prev => prev.map(p =>
                                p.s3Key === pdf.s3Key
                                    ? { ...p, status: 'completed', pagesScanned: pageCount, recipesFound: recipePages.size }
                                    : p
                            ))
                            setCompletedCount(prev => prev + 1)
                            continue
                        }
                    } catch (e) {
                        console.log(`[Batch] ${pdf.name}: Could not fetch existing pages, scanning all`)
                    }
                }

                console.log(`[Batch] ${pdf.name}: Scanning ${pagesToScan.length} pages with concurrency ${concurrency}`)

                const scanRes = await fetch(`${API_BASE}/api/scan`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        s3Key: pdf.s3Key,
                        pages: pagesToScan,
                        concurrency
                    })
                })

                if (!scanRes.ok) {
                    console.log(`[Batch] ${pdf.name}: Failed to start scan`)
                    setPdfs(prev => prev.map(p =>
                        p.s3Key === pdf.s3Key ? { ...p, status: 'failed', error: 'Failed to start scan' } : p
                    ))
                    continue
                }

                const { jobId } = await scanRes.json()
                console.log(`[Batch] ${pdf.name}: Job started with ID ${jobId}`)

                // Update with job ID
                setPdfs(prev => prev.map(p =>
                    p.s3Key === pdf.s3Key ? { ...p, jobId } : p
                ))

                // Poll for completion - WAIT until this job is done
                let jobDone = false
                let pollCount = 0
                const maxPolls = 1000 // Safety limit

                while (!jobDone && pollCount < maxPolls) {
                    pollCount++
                    await new Promise(resolve => setTimeout(resolve, 2000))

                    try {
                        const status = await pollJobStatus(jobId)

                        // Update progress
                        setPdfs(prev => prev.map(p =>
                            p.s3Key === pdf.s3Key
                                ? { ...p, pagesScanned: status.current, recipesFound: status.resultCount }
                                : p
                        ))

                        if (status.status === 'completed') {
                            jobDone = true
                            console.log(`[Batch] ${pdf.name}: COMPLETED - ${status.resultCount} recipes`)
                            setPdfs(prev => prev.map(p =>
                                p.s3Key === pdf.s3Key
                                    ? { ...p, status: 'completed', pagesScanned: status.total, recipesFound: status.resultCount }
                                    : p
                            ))
                            setCompletedCount(prev => prev + 1)
                            setTotalRecipes(prev => prev + status.resultCount)
                        } else if (status.status === 'failed') {
                            jobDone = true
                            console.log(`[Batch] ${pdf.name}: FAILED`)
                            setPdfs(prev => prev.map(p =>
                                p.s3Key === pdf.s3Key ? { ...p, status: 'failed', error: 'Scan failed' } : p
                            ))
                        }
                        // If still processing, continue polling
                    } catch (pollError) {
                        console.error(`[Batch] ${pdf.name}: Poll error`, pollError)
                        // Continue polling on error
                    }
                }

                if (!jobDone) {
                    console.log(`[Batch] ${pdf.name}: Timed out waiting for completion`)
                    setPdfs(prev => prev.map(p =>
                        p.s3Key === pdf.s3Key ? { ...p, status: 'failed', error: 'Timeout' } : p
                    ))
                }

            } catch (error) {
                console.error(`[Batch] ${pdf.name}: Error`, error)
                setPdfs(prev => prev.map(p =>
                    p.s3Key === pdf.s3Key ? { ...p, status: 'failed', error: String(error) } : p
                ))
            }

            // Small delay between PDFs to be safe
            await new Promise(resolve => setTimeout(resolve, 1000))
        }

        console.log('[Batch] All PDFs completed')
        setScanning(false)
        setCurrentPdf(null)
    }

    const getStatusIcon = (status?: string) => {
        switch (status) {
            case 'pending': return '⏳'
            case 'scanning': return '🔄'
            case 'completed': return '✅'
            case 'failed': return '❌'
            default: return '📄'
        }
    }

    const getStatusColor = (status?: string) => {
        switch (status) {
            case 'pending': return 'var(--warning)'
            case 'scanning': return 'var(--accent-primary)'
            case 'completed': return 'var(--success)'
            case 'failed': return 'var(--danger)'
            default: return 'var(--text-secondary)'
        }
    }

    if (loading) {
        return (
            <div className="loading">
                <div className="spinner"></div>
                <p>Loading PDFs...</p>
            </div>
        )
    }

    return (
        <div>
            <div className="page-header">
                <div>
                    <h2>🚀 Batch Scanner</h2>
                    <p>Queue multiple PDFs for scanning</p>
                </div>
            </div>

            {/* Controls */}
            <div className="card mb-4">
                <div className="card-header">
                    <h3 className="card-title">Settings</h3>
                </div>
                <div className="flex gap-4 items-center flex-wrap">
                    <div>
                        <label className="text-sm text-muted mb-1 block">Concurrency (pages scanned in parallel)</label>
                        <div className="flex items-center gap-2">
                            <input
                                type="range"
                                min="1"
                                max="100"
                                value={concurrency}
                                onChange={(e) => setConcurrency(parseInt(e.target.value))}
                                disabled={scanning}
                                style={{ width: '150px' }}
                            />
                            <input
                                type="number"
                                min="1"
                                max="100"
                                value={concurrency}
                                onChange={(e) => setConcurrency(Math.min(100, Math.max(1, parseInt(e.target.value) || 1)))}
                                disabled={scanning}
                                style={{ width: '60px' }}
                                className="input"
                            />
                        </div>
                    </div>

                    <div className="flex gap-2 flex-wrap items-center">
                        <button className="btn btn-secondary btn-sm" onClick={selectAll} disabled={scanning}>
                            Select All
                        </button>
                        <button className="btn btn-secondary btn-sm" onClick={selectNone} disabled={scanning}>
                            Select None
                        </button>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginLeft: '16px' }}>
                            <span className="text-sm">Scan mode:</span>
                            <select
                                value={scanMode}
                                onChange={(e) => setScanMode(e.target.value as 'all' | 'skip-recipes' | 'skip-all')}
                                disabled={scanning}
                                className="input"
                                style={{ fontSize: '0.9rem', padding: '4px 8px' }}
                            >
                                <option value="skip-recipes">🔄 Rescan non-recipe pages (recommended)</option>
                                <option value="skip-all">⏭️ Skip all scanned pages</option>
                                <option value="all">📄 Scan all pages (rescan everything)</option>
                            </select>
                        </div>
                    </div>

                    <div style={{ marginLeft: 'auto' }}>
                        <button
                            className="btn btn-primary"
                            onClick={startBatchScan}
                            disabled={scanning || selectedPdfs.length === 0}
                        >
                            {scanning ? (
                                <>🔄 Scanning {batchProgress.current}/{batchProgress.total}...</>
                            ) : (
                                <>🚀 Start Batch Scan ({selectedPdfs.length} PDFs)</>
                            )}
                        </button>
                    </div>
                </div>
            </div>

            {/* Progress Summary */}
            {scanning && (
                <div className="card mb-4" style={{ background: 'var(--bg-tertiary)' }}>
                    <div className="flex justify-between items-center">
                        <div>
                            <h4 style={{ color: 'var(--text-primary)' }}>
                                📄 Currently scanning: {currentPdf}
                            </h4>
                            <p className="text-muted text-sm">
                                PDF {batchProgress.current} of {batchProgress.total}
                            </p>
                        </div>
                        <div className="text-right">
                            <div className="text-lg font-bold" style={{ color: 'var(--success)' }}>
                                {totalRecipes} recipes found
                            </div>
                            <div className="text-sm text-muted">
                                {completedCount} PDFs completed
                            </div>
                        </div>
                    </div>
                    <div style={{
                        marginTop: '12px',
                        background: 'var(--bg-secondary)',
                        borderRadius: 'var(--radius-sm)',
                        height: '8px',
                        overflow: 'hidden'
                    }}>
                        <div style={{
                            width: `${(batchProgress.current / batchProgress.total) * 100}%`,
                            height: '100%',
                            background: 'var(--accent-primary)',
                            transition: 'width 0.3s ease'
                        }}></div>
                    </div>
                </div>
            )}

            {/* PDF List */}
            <div className="card">
                <div className="card-header">
                    <h3 className="card-title">PDFs ({pdfs.length} total, {selectedPdfs.length} selected)</h3>
                </div>

                <div style={{ maxHeight: 'calc(100vh - 400px)', overflow: 'auto' }}>
                    <table className="table">
                        <thead>
                            <tr>
                                <th style={{ width: '40px' }}></th>
                                <th>File</th>
                                <th>Size</th>
                                <th>Status</th>
                                <th>Progress</th>
                                <th>Recipes</th>
                            </tr>
                        </thead>
                        <tbody>
                            {pdfs.map(pdf => (
                                <tr
                                    key={pdf.s3Key}
                                    style={{
                                        background: pdf.selected ? 'rgba(139, 92, 246, 0.1)' : undefined,
                                        cursor: scanning ? 'default' : 'pointer'
                                    }}
                                    onClick={() => !scanning && toggleSelect(pdf.s3Key)}
                                >
                                    <td>
                                        <input
                                            type="checkbox"
                                            checked={pdf.selected || false}
                                            onChange={() => toggleSelect(pdf.s3Key)}
                                            disabled={scanning}
                                            onClick={e => e.stopPropagation()}
                                        />
                                    </td>
                                    <td>
                                        <span style={{ color: 'var(--text-primary)' }}>
                                            {getStatusIcon(pdf.status)} {pdf.name}
                                        </span>
                                    </td>
                                    <td className="text-muted">
                                        {(pdf.size / 1024 / 1024).toFixed(1)} MB
                                    </td>
                                    <td>
                                        <span style={{ color: getStatusColor(pdf.status) }}>
                                            {pdf.status || '—'}
                                        </span>
                                    </td>
                                    <td>
                                        {pdf.status === 'scanning' && (
                                            <span className="text-muted">
                                                {pdf.pagesScanned || 0} pages...
                                            </span>
                                        )}
                                        {pdf.status === 'completed' && (
                                            <span style={{ color: 'var(--success)' }}>
                                                ✓ {pdf.pagesScanned} pages
                                            </span>
                                        )}
                                        {pdf.status === 'failed' && (
                                            <span style={{ color: 'var(--danger)' }}>
                                                {pdf.error}
                                            </span>
                                        )}
                                    </td>
                                    <td>
                                        {pdf.recipesFound !== undefined && pdf.recipesFound > 0 && (
                                            <span className="tag tag-primary">{pdf.recipesFound}</span>
                                        )}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Completion Summary */}
            {!scanning && completedCount > 0 && (
                <div className="card mt-4" style={{ background: 'var(--success)', color: '#fff' }}>
                    <div className="flex justify-between items-center">
                        <h3>✅ Batch Scan Complete!</h3>
                        <div className="text-right">
                            <div className="text-2xl font-bold">{totalRecipes} recipes</div>
                            <div>from {completedCount} PDFs</div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
