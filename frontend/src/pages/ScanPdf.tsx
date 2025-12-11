import { useState, useEffect, useRef } from 'react'
import { API_BASE } from '../config'

interface PdfFile {
    name: string
    s3Key: string
    size: number
    pageCount: number
    modified: string
}

interface UploadItem {
    id: string
    file: File
    status: 'pending' | 'uploading' | 'success' | 'error'
    progress: number
    result?: {
        filename: string
        s3Key: string
        size: number
        pageCount: number
    }
    error?: string
}

interface ScanResult {
    page: number
    success?: boolean
    skipped?: boolean
    error?: string
    reason?: string
    recipe?: {
        id: string
        title: string
        tags: string[]
    }
}

export default function ScanPdf() {
    const [pdfs, setPdfs] = useState<PdfFile[]>([])
    const [selectedPdf, setSelectedPdf] = useState<PdfFile | null>(null)
    const [selectedPages, setSelectedPages] = useState<number[]>([])
    const [loading, setLoading] = useState(false)
    const [scanning, setScanning] = useState(false)
    const [results, setResults] = useState<ScanResult[]>([])
    const [progress, setProgress] = useState<{ current: number, total: number, message: string } | null>(null)
    const [concurrency, setConcurrency] = useState(5) // Parallel processing

    // Batch upload state
    const [isDragging, setIsDragging] = useState(false)
    const [uploadQueue, setUploadQueue] = useState<UploadItem[]>([])
    const [isUploading, setIsUploading] = useState(false)
    const fileInputRef = useRef<HTMLInputElement>(null)

    // Clear storage state
    const [showClearModal, setShowClearModal] = useState(false)
    const [clearingStatus, setClearingStatus] = useState<'idle' | 'clearing' | 'done' | 'error'>('idle')
    const [clearResult, setClearResult] = useState<{ s3Deleted: number, dbReset: boolean, error?: string } | null>(null)
    const [loadingPageCount, setLoadingPageCount] = useState(false)

    const fetchPdfs = async () => {
        setLoading(true)
        try {
            const res = await fetch(`${API_BASE}/api/pdfs`)
            const data = await res.json()
            setPdfs(data.pdfs || [])
        } catch (error) {
            console.error('Failed to fetch PDFs:', error)
        } finally {
            setLoading(false)
        }
    }

    useEffect(() => {
        fetchPdfs()
    }, [])

    // Process upload queue
    useEffect(() => {
        const processQueue = async () => {
            if (isUploading) return

            const pending = uploadQueue.find(item => item.status === 'pending')
            if (!pending) return

            setIsUploading(true)

            // Update status to uploading
            setUploadQueue(prev => prev.map(item =>
                item.id === pending.id ? { ...item, status: 'uploading' as const, progress: 0 } : item
            ))

            try {
                const formData = new FormData()
                formData.append('file', pending.file)

                // Simulate progress
                const progressInterval = setInterval(() => {
                    setUploadQueue(prev => prev.map(item =>
                        item.id === pending.id && item.status === 'uploading'
                            ? { ...item, progress: Math.min(item.progress + 15, 90) }
                            : item
                    ))
                }, 150)

                const res = await fetch(`${API_BASE}/api/upload`, {
                    method: 'POST',
                    body: formData,
                })

                clearInterval(progressInterval)

                if (!res.ok) {
                    const error = await res.json()
                    throw new Error(error.error || 'Upload failed')
                }

                const data = await res.json()

                setUploadQueue(prev => prev.map(item =>
                    item.id === pending.id
                        ? { ...item, status: 'success' as const, progress: 100, result: data }
                        : item
                ))

            } catch (error) {
                setUploadQueue(prev => prev.map(item =>
                    item.id === pending.id
                        ? { ...item, status: 'error' as const, error: error instanceof Error ? error.message : 'Upload failed' }
                        : item
                ))
            } finally {
                setIsUploading(false)
            }
        }

        processQueue()
    }, [uploadQueue, isUploading])

    // Refresh PDF list when all uploads complete
    useEffect(() => {
        const allDone = uploadQueue.length > 0 && uploadQueue.every(item => item.status === 'success' || item.status === 'error')
        if (allDone && uploadQueue.some(item => item.status === 'success')) {
            fetchPdfs()
        }
    }, [uploadQueue])

    const handleDragOver = (e: React.DragEvent) => {
        e.preventDefault()
        setIsDragging(true)
    }

    const handleDragLeave = (e: React.DragEvent) => {
        e.preventDefault()
        setIsDragging(false)
    }

    const handleDrop = async (e: React.DragEvent) => {
        e.preventDefault()
        setIsDragging(false)

        const files = Array.from(e.dataTransfer.files)
        addFilesToQueue(files)
    }

    const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files ? Array.from(e.target.files) : []
        addFilesToQueue(files)
        // Reset input so same files can be selected again
        if (fileInputRef.current) {
            fileInputRef.current.value = ''
        }
    }

    const addFilesToQueue = (files: File[]) => {
        const pdfFiles = files.filter(f => f.name.toLowerCase().endsWith('.pdf'))

        if (pdfFiles.length === 0) {
            return
        }

        const newItems: UploadItem[] = pdfFiles.map(file => ({
            id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
            file,
            status: 'pending' as const,
            progress: 0,
        }))

        setUploadQueue(prev => [...prev, ...newItems])
    }

    const clearCompletedUploads = () => {
        setUploadQueue(prev => prev.filter(item => item.status !== 'success' && item.status !== 'error'))
    }

    const cancelUpload = (id: string) => {
        setUploadQueue(prev => prev.filter(item => item.id !== id))
    }

    const openClearModal = () => {
        setClearingStatus('idle')
        setClearResult(null)
        setShowClearModal(true)
    }

    const closeClearModal = () => {
        setShowClearModal(false)
        setClearingStatus('idle')
        setClearResult(null)
    }

    const executeClear = async () => {
        setClearingStatus('clearing')
        setClearResult(null)

        try {
            const res = await fetch(`${API_BASE}/api/pdfs/clear`, { method: 'DELETE' })
            const data = await res.json()

            if (data.success) {
                setClearingStatus('done')
                setClearResult({ s3Deleted: data.s3Deleted, dbReset: data.dbReset })
                fetchPdfs()
                setUploadQueue([])
            } else {
                setClearingStatus('error')
                setClearResult({ s3Deleted: 0, dbReset: false, error: data.errors?.join(', ') || 'Unknown error' })
            }
        } catch (error) {
            setClearingStatus('error')
            setClearResult({ s3Deleted: 0, dbReset: false, error: String(error) })
        }
    }

    const handleSelectPdf = async (pdf: PdfFile) => {
        setSelectedPdf(pdf)
        setSelectedPages([])
        setResults([])
        setProgress(null)

        // Fetch page count if not already loaded
        if (pdf.pageCount === 0 && pdf.s3Key) {
            setLoadingPageCount(true)
            try {
                const res = await fetch(`${API_BASE}/api/pdf/${encodeURIComponent(pdf.name)}`)
                const data = await res.json()
                if (data.pageCount) {
                    // Update the PDF with actual page count
                    setSelectedPdf({ ...pdf, pageCount: data.pageCount })
                    // Also update in the list
                    setPdfs(prev => prev.map(p =>
                        p.s3Key === pdf.s3Key ? { ...p, pageCount: data.pageCount } : p
                    ))
                }
            } catch (error) {
                console.error('Failed to fetch page count:', error)
            } finally {
                setLoadingPageCount(false)
            }
        }
    }

    const togglePage = (page: number) => {
        setSelectedPages(prev =>
            prev.includes(page)
                ? prev.filter(p => p !== page)
                : [...prev, page].sort((a, b) => a - b)
        )
    }

    const selectAllPages = () => {
        if (!selectedPdf) return
        setSelectedPages(Array.from({ length: selectedPdf.pageCount }, (_, i) => i + 1))
    }

    const selectRange = () => {
        const start = prompt('Start page:')
        const end = prompt('End page:')
        if (start && end) {
            const pages = []
            for (let i = parseInt(start); i <= parseInt(end); i++) {
                pages.push(i)
            }
            setSelectedPages(pages)
        }
    }

    const handleScan = async () => {
        if (!selectedPdf || selectedPages.length === 0) return

        setScanning(true)
        setResults([])
        setProgress({ current: 0, total: selectedPages.length, message: 'Assigning job...' })

        try {
            const res = await fetch(`${API_BASE}/api/scan`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    s3Key: selectedPdf.s3Key,
                    pages: selectedPages,
                    concurrency
                })
            })
            const { jobId } = await res.json()

            if (!jobId) {
                console.error('No job ID returned')
                setScanning(false)
                return
            }

            const poll = setInterval(async () => {
                try {
                    const statusRes = await fetch(`${API_BASE}/api/scan/status/${jobId}`)
                    const status = await statusRes.json()

                    if (status.results) {
                        setResults(status.results)
                    }

                    setProgress({
                        current: status.current,
                        total: status.total,
                        message: status.message || 'Processing...'
                    })

                    if (status.status === 'completed' || status.status === 'failed') {
                        clearInterval(poll)
                        setScanning(false)
                        if (status.status === 'failed') {
                            alert('Scan failed: ' + status.error)
                        }
                    }
                } catch (e) {
                    console.error('Polling failed:', e)
                    clearInterval(poll)
                    setScanning(false)
                }
            }, 1000)

        } catch (error) {
            console.error('Scan failed:', error)
            setScanning(false)
        }
    }

    const formatSize = (bytes: number) => {
        if (bytes > 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
        return `${(bytes / 1024).toFixed(1)} KB`
    }

    const completedCount = uploadQueue.filter(i => i.status === 'success').length
    const errorCount = uploadQueue.filter(i => i.status === 'error').length
    const pendingCount = uploadQueue.filter(i => i.status === 'pending' || i.status === 'uploading').length

    return (
        <div>
            <div className="page-header">
                <h2>Scan PDFs</h2>
                <p>Upload and extract recipes from PDF cookbooks</p>
            </div>

            {/* Upload Dropzone */}
            <div className="card mb-4">
                <div className="card-header">
                    <div>
                        <h3 className="card-title">📤 Upload PDFs</h3>
                        <span className="text-muted text-sm">Drop up to 100 files at once</span>
                    </div>
                    <button
                        className="btn btn-sm btn-danger"
                        onClick={(e) => { e.stopPropagation(); openClearModal(); }}
                        title="Delete all PDFs from S3 storage"
                    >
                        🗑️ Clear Storage
                    </button>
                </div>

                <div
                    className={`upload-dropzone ${isDragging ? 'dragging' : ''}`}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() => fileInputRef.current?.click()}
                >
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf"
                        multiple
                        onChange={handleFileSelect}
                        style={{ display: 'none' }}
                    />
                    <span className="upload-icon">📚</span>
                    <h3>Drop your PDFs here</h3>
                    <p>or click to browse files • supports batch upload</p>
                    <button className="upload-btn" type="button">
                        ✨ Choose Files
                    </button>
                </div>

                {/* Upload Queue */}
                {uploadQueue.length > 0 && (
                    <div className="mt-4">
                        <div className="flex justify-between items-center mb-3">
                            <div className="flex gap-3">
                                {completedCount > 0 && (
                                    <span className="tag tag-primary">✓ {completedCount} uploaded</span>
                                )}
                                {pendingCount > 0 && (
                                    <span className="tag">⏳ {pendingCount} pending</span>
                                )}
                                {errorCount > 0 && (
                                    <span className="tag" style={{ background: 'rgba(239, 68, 68, 0.15)', color: 'var(--error)' }}>
                                        ✗ {errorCount} failed
                                    </span>
                                )}
                            </div>
                            {(completedCount > 0 || errorCount > 0) && (
                                <button className="btn btn-sm btn-secondary" onClick={clearCompletedUploads}>
                                    Clear Completed
                                </button>
                            )}
                        </div>

                        <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
                            {uploadQueue.map(item => (
                                <div key={item.id} className="upload-queue-item">
                                    <div className="upload-queue-info">
                                        <span className="upload-queue-icon">
                                            {item.status === 'success' && '✅'}
                                            {item.status === 'error' && '❌'}
                                            {item.status === 'uploading' && '⏳'}
                                            {item.status === 'pending' && '📄'}
                                        </span>
                                        <div className="upload-queue-details">
                                            <div className="upload-queue-name">{item.file.name}</div>
                                            <div className="upload-queue-meta">
                                                {formatSize(item.file.size)}
                                                {item.result && ` • ${item.result.pageCount} pages`}
                                                {item.error && <span className="text-error"> • {item.error}</span>}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="upload-queue-actions">
                                        {(item.status === 'pending') && (
                                            <button
                                                className="btn btn-sm btn-secondary"
                                                onClick={(e) => { e.stopPropagation(); cancelUpload(item.id) }}
                                            >
                                                ✗
                                            </button>
                                        )}
                                        {item.status === 'uploading' && (
                                            <span className="text-muted">{item.progress}%</span>
                                        )}
                                        {item.status === 'success' && item.result && (
                                            <button
                                                className="btn btn-sm btn-primary"
                                                onClick={(e) => {
                                                    e.stopPropagation()
                                                    if (item.result) {
                                                        handleSelectPdf({
                                                            name: item.result.filename,
                                                            s3Key: item.result.s3Key,
                                                            size: item.result.size,
                                                            pageCount: item.result.pageCount,
                                                            modified: new Date().toISOString()
                                                        })
                                                    }
                                                }}
                                            >
                                                Scan
                                            </button>
                                        )}
                                    </div>
                                    {item.status === 'uploading' && (
                                        <div className="upload-queue-progress">
                                            <div
                                                className="upload-queue-progress-bar"
                                                style={{ width: `${item.progress}%` }}
                                            />
                                        </div>
                                    )}
                                </div>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            <div className="grid grid-2">
                {/* PDF List */}
                <div className="card">
                    <div className="card-header">
                        <h3 className="card-title">Available PDFs</h3>
                        <div className="flex gap-2">
                            <span className="tag">{pdfs.length} files</span>
                            <button className="btn btn-sm btn-secondary" onClick={fetchPdfs} disabled={loading}>
                                {loading ? '...' : '�'}
                            </button>
                        </div>
                    </div>

                    {pdfs.length === 0 ? (
                        <div className="empty-state">
                            <div className="icon">📄</div>
                            <h3>No PDFs found</h3>
                            <p>Upload a PDF to get started</p>
                        </div>
                    ) : (
                        <div style={{ maxHeight: '400px', overflowY: 'auto' }}>
                            {pdfs.map(pdf => (
                                <div
                                    key={pdf.s3Key}
                                    className={`pdf-item ${selectedPdf?.s3Key === pdf.s3Key ? 'selected' : ''}`}
                                    onClick={() => handleSelectPdf(pdf)}
                                    style={{ cursor: 'pointer', borderColor: selectedPdf?.s3Key === pdf.s3Key ? 'var(--accent-primary)' : undefined }}
                                >
                                    <div className="pdf-info">
                                        <span className="pdf-icon">📕</span>
                                        <div>
                                            <div className="pdf-name">{pdf.name}</div>
                                            <div className="pdf-meta">
                                                {pdf.pageCount} pages • {formatSize(pdf.size)}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>

                {/* Page Selector */}
                <div className="card">
                    <div className="card-header">
                        <h3 className="card-title">Select Pages</h3>
                        {selectedPdf && (
                            <div className="flex gap-2">
                                <button className="btn btn-sm btn-secondary" onClick={selectAllPages}>
                                    Select All
                                </button>
                                <button className="btn btn-sm btn-secondary" onClick={selectRange}>
                                    Range
                                </button>
                                <button className="btn btn-sm btn-secondary" onClick={() => setSelectedPages([])}>
                                    Clear
                                </button>
                            </div>
                        )}
                    </div>

                    {!selectedPdf ? (
                        <div className="empty-state">
                            <div className="icon">👆</div>
                            <h3>Select a PDF</h3>
                            <p>Choose a PDF from the list to select pages</p>
                        </div>
                    ) : loadingPageCount ? (
                        <div className="empty-state">
                            <div className="spinner"></div>
                            <p className="mt-2">Loading pages...</p>
                        </div>
                    ) : selectedPdf.pageCount === 0 ? (
                        <div className="empty-state">
                            <div className="icon">⚠️</div>
                            <h3>Unable to read PDF</h3>
                            <p>Could not determine page count for this file</p>
                        </div>
                    ) : (
                        <>
                            <div className="mb-3">
                                <span className="text-muted">
                                    {selectedPages.length} of {selectedPdf.pageCount} pages selected
                                </span>
                            </div>

                            <div className="page-selector">
                                {Array.from({ length: Math.min(selectedPdf.pageCount, 100) }, (_, i) => i + 1).map(page => (
                                    <button
                                        key={page}
                                        className={`page-btn ${selectedPages.includes(page) ? 'selected' : ''}`}
                                        onClick={() => togglePage(page)}
                                    >
                                        {page}
                                    </button>
                                ))}
                                {selectedPdf.pageCount > 100 && (
                                    <div className="text-muted text-sm mt-2 w-full">
                                        Showing first 100 pages. Use "Range" to select more.
                                    </div>
                                )}
                            </div>

                            {/* Concurrency Slider */}
                            <div className="mt-4" style={{ padding: '12px', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)' }}>
                                <div className="flex justify-between items-center mb-2">
                                    <label className="text-sm font-medium">Parallel Processing</label>
                                    <span className="tag tag-primary">{concurrency}x</span>
                                </div>
                                <input
                                    type="range"
                                    min="1"
                                    max="10"
                                    value={concurrency}
                                    onChange={(e) => setConcurrency(parseInt(e.target.value))}
                                    style={{ width: '100%', cursor: 'pointer' }}
                                />
                                <div className="flex justify-between text-xs text-muted mt-1">
                                    <span>Sequential</span>
                                    <span>Max Parallel</span>
                                </div>
                            </div>

                            <div className="mt-4">
                                <button
                                    className="btn btn-primary w-full"
                                    onClick={handleScan}
                                    disabled={selectedPages.length === 0 || scanning}
                                >
                                    {scanning ? (
                                        <>⏳ Scanning...</>
                                    ) : (
                                        <>🔍 Scan {selectedPages.length} Page(s)</>
                                    )}
                                </button>
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* Progress Bar */}
            {scanning && progress && (
                <div className="card mb-4" style={{ border: '1px solid var(--accent-primary)' }}>
                    <div className="flex justify-between mb-2">
                        <span className="text-secondary font-medium">{progress.message}</span>
                        <span className="font-bold">{Math.round((progress.current / (progress.total || 1)) * 100)}%</span>
                    </div>
                    <div style={{ height: '8px', background: 'var(--bg-tertiary)', borderRadius: '4px', overflow: 'hidden' }}>
                        <div style={{
                            height: '100%',
                            width: `${(progress.current / (progress.total || 1)) * 100}%`,
                            background: 'var(--accent-primary)',
                            transition: 'width 0.5s ease'
                        }} />
                    </div>
                </div>
            )}

            {/* Results */}
            {results.length > 0 && (
                <div className="card mt-4">
                    <div className="card-header">
                        <h3 className="card-title">Scan Results</h3>
                        <span className="tag tag-primary">
                            {results.filter(r => r.success).length} recipes found
                        </span>
                    </div>

                    <div className="table-container">
                        <table>
                            <thead>
                                <tr>
                                    <th>Page</th>
                                    <th>Status</th>
                                    <th>Recipe</th>
                                    <th>Tags</th>
                                </tr>
                            </thead>
                            <tbody>
                                {results.map(result => (
                                    <tr key={result.page}>
                                        <td>{result.page}</td>
                                        <td>
                                            {result.success && <span className="text-success">✓ Success</span>}
                                            {result.skipped && <span className="text-muted">⏭ Skipped</span>}
                                            {result.error && <span className="text-error">✗ Error</span>}
                                        </td>
                                        <td>
                                            {result.recipe?.title || result.reason || result.error || '-'}
                                        </td>
                                        <td>
                                            <div className="tags">
                                                {result.recipe?.tags?.map(tag => (
                                                    <span key={tag} className="tag">{tag}</span>
                                                ))}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Clear Storage Modal */}
            {showClearModal && (
                <div className="modal-overlay" onClick={closeClearModal}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '450px' }}>
                        <div className="modal-header">
                            <h3 className="modal-title">🗑️ Clear Storage</h3>
                            <button className="modal-close" onClick={closeClearModal}>×</button>
                        </div>
                        <div className="modal-body">
                            {clearingStatus === 'idle' && (
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⚠️</div>
                                    <p style={{ marginBottom: '1rem', fontSize: '1.1rem' }}>
                                        This will <strong>permanently delete</strong> all PDFs from S3 storage and reset the recipe database.
                                    </p>
                                    <p className="text-muted">This action cannot be undone.</p>
                                </div>
                            )}
                            {clearingStatus === 'clearing' && (
                                <div style={{ textAlign: 'center', padding: '2rem' }}>
                                    <div className="spinner" style={{ marginBottom: '1rem' }}></div>
                                    <p>Clearing storage...</p>
                                </div>
                            )}
                            {clearingStatus === 'done' && clearResult && (
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>✅</div>
                                    <p style={{ fontSize: '1.2rem', marginBottom: '1rem' }}>Storage Cleared!</p>
                                    <div style={{ background: 'var(--bg-tertiary)', padding: '1rem', borderRadius: 'var(--radius-md)' }}>
                                        <p>📦 S3 Files Deleted: <strong>{clearResult.s3Deleted}</strong></p>
                                        <p>🗄️ Database: <strong>{clearResult.dbReset ? 'Reset' : 'Failed'}</strong></p>
                                    </div>
                                </div>
                            )}
                            {clearingStatus === 'error' && clearResult && (
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>❌</div>
                                    <p style={{ fontSize: '1.2rem', marginBottom: '1rem', color: 'var(--danger)' }}>Error!</p>
                                    <p className="text-muted">{clearResult.error}</p>
                                </div>
                            )}
                        </div>
                        <div className="modal-footer">
                            {clearingStatus === 'idle' && (
                                <>
                                    <button className="btn btn-secondary" onClick={closeClearModal}>
                                        Cancel
                                    </button>
                                    <button className="btn btn-danger" onClick={executeClear}>
                                        🗑️ Yes, Delete Everything
                                    </button>
                                </>
                            )}
                            {clearingStatus === 'clearing' && (
                                <button className="btn btn-secondary" disabled>
                                    Please wait...
                                </button>
                            )}
                            {(clearingStatus === 'done' || clearingStatus === 'error') && (
                                <button className="btn btn-primary" onClick={closeClearModal}>
                                    Close
                                </button>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
