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

    const handleNuke = async () => {
        if (!confirm('WARNING: This will DELETE ALL RECIPES from the database. This action cannot be undone. Are you sure?')) {
            return
        }

        try {
            const res = await fetch(`${API_BASE}/api/nuke`, { method: 'DELETE' })
            if (res.ok) {
                alert('Database reset successfully.')
                fetchStats()
            } else {
                alert('Failed to reset database.')
            }
        } catch (e) {
            console.error(e)
            alert('Error resetting database.')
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
                    <button className="btn btn-danger" onClick={handleNuke} style={{ marginLeft: 'auto' }}>
                        ☢️ Reset Database
                    </button>
                </div>
            </div>
        </div>
    )
}
