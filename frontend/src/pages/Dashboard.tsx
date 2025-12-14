import { useState, useEffect } from 'react'
import { API_BASE } from '../config'

interface Stats {
    total_recipes: string
    unique_pdfs: string
    recipes_with_embeddings: string
    last_extracted: string | null
}

export default function Dashboard() {
    const [stats, setStats] = useState<Stats | null>(null)
    const [s3PdfCount, setS3PdfCount] = useState<number>(0)
    const [loading, setLoading] = useState(true)

    // Reset modal state
    const [showResetModal, setShowResetModal] = useState(false)
    const [resetStatus, setResetStatus] = useState<'idle' | 'resetting' | 'done' | 'error'>('idle')
    const [resetError, setResetError] = useState<string | null>(null)

    useEffect(() => {
        fetchStats()
    }, [])

    const fetchStats = async () => {
        try {
            const res = await fetch(`${API_BASE}/api/stats`)
            const data = await res.json()
            setStats(data.stats)
            setS3PdfCount(data.s3PdfCount || 0)
        } catch (error) {
            console.error('Failed to fetch stats:', error)
        } finally {
            setLoading(false)
        }
    }

    const openResetModal = () => {
        setResetStatus('idle')
        setResetError(null)
        setShowResetModal(true)
    }

    const closeResetModal = () => {
        setShowResetModal(false)
        setResetStatus('idle')
        setResetError(null)
    }

    const executeReset = async () => {
        setResetStatus('resetting')
        setResetError(null)

        try {
            const res = await fetch(`${API_BASE}/api/nuke`, { method: 'DELETE' })
            if (res.ok) {
                setResetStatus('done')
                fetchStats()
            } else {
                setResetStatus('error')
                setResetError('Failed to reset database')
            }
        } catch (e) {
            setResetStatus('error')
            setResetError(String(e))
        }
    }

    if (loading) {
        return (
            <div className="loading">
                <div className="spinner"></div>
                <p>Loading dashboard...</p>
            </div>
        )
    }

    return (
        <div>
            <div className="page-header">
                <h2>Dashboard</h2>
                <p>Overview of your recipe database</p>
            </div>

            <div className="grid grid-4 mb-4">
                <div className="stat-card">
                    <div className="stat-value">{stats?.total_recipes || 0}</div>
                    <div className="stat-label">Total Recipes</div>
                </div>
                <div className="stat-card">
                    <div className="stat-value">{s3PdfCount}</div>
                    <div className="stat-label">PDFs in S3</div>
                </div>
                <div className="stat-card">
                    <div className="stat-value">{stats?.unique_pdfs || 0}</div>
                    <div className="stat-label">PDFs Scanned</div>
                </div>
                <div className="stat-card">
                    <div className="stat-value">
                        {stats?.last_extracted
                            ? new Date(stats.last_extracted).toLocaleDateString()
                            : 'Never'}
                    </div>
                    <div className="stat-label">Last Extracted</div>
                </div>
            </div>

            <div className="card">
                <div className="card-header">
                    <h3 className="card-title">Quick Actions</h3>
                </div>
                <div className="flex gap-3">
                    <button className="btn btn-primary">
                        📄 Scan New PDF
                    </button>
                    <button className="btn btn-secondary">
                        🔍 Search Recipes
                    </button>
                    <button className="btn btn-secondary" onClick={fetchStats}>
                        🔄 Refresh Stats
                    </button>
                    <button className="btn btn-danger" onClick={openResetModal} style={{ marginLeft: 'auto' }}>
                        ☢️ Reset Database
                    </button>
                </div>
            </div>

            {/* Reset Database Modal */}
            {showResetModal && (
                <div className="modal-overlay" onClick={closeResetModal}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '450px' }}>
                        <div className="modal-header">
                            <h3 className="modal-title">☢️ Reset Database</h3>
                            <button className="modal-close" onClick={closeResetModal}>×</button>
                        </div>
                        <div className="modal-body">
                            {resetStatus === 'idle' && (
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>⚠️</div>
                                    <p style={{ marginBottom: '1rem', fontSize: '1.1rem' }}>
                                        This will <strong>permanently delete ALL RECIPES</strong> from the database.
                                    </p>
                                    <p className="text-muted">This action cannot be undone. PDFs in S3 will not be affected.</p>
                                </div>
                            )}
                            {resetStatus === 'resetting' && (
                                <div style={{ textAlign: 'center', padding: '2rem' }}>
                                    <div className="spinner" style={{ marginBottom: '1rem' }}></div>
                                    <p>Resetting database...</p>
                                </div>
                            )}
                            {resetStatus === 'done' && (
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>✅</div>
                                    <p style={{ fontSize: '1.2rem', marginBottom: '1rem' }}>Database Reset!</p>
                                    <p className="text-muted">All recipes have been deleted.</p>
                                </div>
                            )}
                            {resetStatus === 'error' && (
                                <div style={{ textAlign: 'center' }}>
                                    <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>❌</div>
                                    <p style={{ fontSize: '1.2rem', marginBottom: '1rem', color: 'var(--danger)' }}>Error!</p>
                                    <p className="text-muted">{resetError}</p>
                                </div>
                            )}
                        </div>
                        <div className="modal-footer">
                            {resetStatus === 'idle' && (
                                <>
                                    <button className="btn btn-secondary" onClick={closeResetModal}>
                                        Cancel
                                    </button>
                                    <button className="btn btn-danger" onClick={executeReset}>
                                        ☢️ Yes, Delete All Recipes
                                    </button>
                                </>
                            )}
                            {resetStatus === 'resetting' && (
                                <button className="btn btn-secondary" disabled>
                                    Please wait...
                                </button>
                            )}
                            {(resetStatus === 'done' || resetStatus === 'error') && (
                                <button className="btn btn-primary" onClick={closeResetModal}>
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
