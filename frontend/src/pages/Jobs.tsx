import { useState, useEffect } from 'react'
import { API_BASE } from '../config'

interface Job {
    id: string
    status: 'pending' | 'processing' | 'completed' | 'failed'
    total: number
    current: number
    message?: string
    filename?: string
    createdAt: string
    completedAt?: string
    resultCount: number
    error?: string
}

export default function Jobs() {
    const [jobs, setJobs] = useState<Job[]>([])
    const [loading, setLoading] = useState(true)
    const [autoRefresh, setAutoRefresh] = useState(true)
    const [cancelling, setCancelling] = useState(false)
    const [cancelMessage, setCancelMessage] = useState<string | null>(null)

    useEffect(() => {
        fetchJobs()
    }, [])

    useEffect(() => {
        if (!autoRefresh) return

        const interval = setInterval(fetchJobs, 3000)
        return () => clearInterval(interval)
    }, [autoRefresh])

    const fetchJobs = async () => {
        try {
            const res = await fetch(`${API_BASE}/api/scan/jobs`)
            const data = await res.json()
            setJobs(data.jobs || [])
        } catch (error) {
            console.error('Failed to fetch jobs:', error)
        } finally {
            setLoading(false)
        }
    }

    const getStatusIcon = (status: string) => {
        switch (status) {
            case 'pending': return '⏳'
            case 'processing': return '🔄'
            case 'completed': return '✅'
            case 'failed': return '❌'
            default: return '❓'
        }
    }

    const getStatusColor = (status: string) => {
        switch (status) {
            case 'pending': return 'var(--warning)'
            case 'processing': return 'var(--accent-primary)'
            case 'completed': return 'var(--success)'
            case 'failed': return 'var(--danger)'
            default: return 'var(--text-muted)'
        }
    }

    const formatDuration = (start: string, end?: string) => {
        const startDate = new Date(start)
        const endDate = end ? new Date(end) : new Date()
        const diffMs = endDate.getTime() - startDate.getTime()
        const diffSecs = Math.floor(diffMs / 1000)

        if (diffSecs < 60) return `${diffSecs}s`
        const mins = Math.floor(diffSecs / 60)
        const secs = diffSecs % 60
        return `${mins}m ${secs}s`
    }

    const cancelAllJobs = async () => {
        setCancelling(true)
        setCancelMessage(null)
        try {
            const res = await fetch(`${API_BASE}/api/scan/jobs`, { method: 'DELETE' })
            const data = await res.json()
            setCancelMessage(`✅ Cancelled ${data.cancelledCount} job(s)`)
            fetchJobs()
            // Clear message after 3 seconds
            setTimeout(() => setCancelMessage(null), 3000)
        } catch (error) {
            console.error('Failed to cancel jobs:', error)
            setCancelMessage('❌ Failed to cancel jobs')
        } finally {
            setCancelling(false)
        }
    }

    const activeJobs = jobs.filter(j => j.status === 'pending' || j.status === 'processing')

    if (loading) {
        return (
            <div className="loading">
                <div className="spinner"></div>
                <p>Loading jobs...</p>
            </div>
        )
    }

    return (
        <div>
            <div className="page-header">
                <div>
                    <h2>Background Jobs</h2>
                    <p>Monitor your PDF scan jobs</p>
                </div>
                <div className="flex gap-2 items-center">
                    <label className="flex items-center gap-2">
                        <input
                            type="checkbox"
                            checked={autoRefresh}
                            onChange={(e) => setAutoRefresh(e.target.checked)}
                        />
                        <span className="text-sm">Auto-refresh</span>
                    </label>
                    <button className="btn btn-secondary btn-sm" onClick={fetchJobs}>
                        🔄 Refresh
                    </button>
                    {activeJobs.length > 0 && (
                        <button
                            className="btn btn-sm"
                            onClick={cancelAllJobs}
                            disabled={cancelling}
                            style={{ background: 'var(--danger)', color: '#fff', opacity: cancelling ? 0.7 : 1 }}
                        >
                            {cancelling ? '⏳ Cancelling...' : '❌ Cancel All'}
                        </button>
                    )}
                    {cancelMessage && (
                        <span style={{
                            padding: '6px 12px',
                            borderRadius: 'var(--radius-sm)',
                            background: cancelMessage.startsWith('✅') ? 'var(--success)' : 'var(--danger)',
                            color: '#fff',
                            fontSize: '0.85rem',
                            animation: 'fadeIn 0.2s ease'
                        }}>
                            {cancelMessage}
                        </span>
                    )}
                </div>
            </div>

            {/* Active Jobs */}
            {activeJobs.length > 0 && (
                <div className="card mb-4">
                    <div className="card-header">
                        <h3 className="card-title">🔄 Active Jobs ({activeJobs.length})</h3>
                    </div>
                    <div className="space-y-3">
                        {activeJobs.map(job => (
                            <div key={job.id} className="p-4 rounded-md" style={{
                                background: 'var(--bg-tertiary)',
                                border: '1px solid var(--border)'
                            }}>
                                <div className="flex justify-between items-start mb-2">
                                    <div>
                                        <span className="font-medium">{job.filename || 'Unknown PDF'}</span>
                                        <span className="text-muted text-sm ml-2">({job.id})</span>
                                    </div>
                                    <span style={{
                                        color: getStatusColor(job.status),
                                        fontWeight: 'bold'
                                    }}>
                                        {getStatusIcon(job.status)} {job.status.toUpperCase()}
                                    </span>
                                </div>

                                <div className="mb-2">
                                    <div className="flex justify-between text-sm mb-1">
                                        <span>{job.message}</span>
                                        <span>{job.current} / {job.total} pages</span>
                                    </div>
                                    <div style={{
                                        background: 'var(--bg-secondary)',
                                        borderRadius: 'var(--radius-sm)',
                                        height: '8px',
                                        overflow: 'hidden'
                                    }}>
                                        <div style={{
                                            width: `${(job.current / job.total) * 100}%`,
                                            height: '100%',
                                            background: 'var(--accent-primary)',
                                            transition: 'width 0.3s ease'
                                        }}></div>
                                    </div>
                                </div>

                                <div className="text-sm text-muted">
                                    Started: {new Date(job.createdAt).toLocaleTimeString()} •
                                    Duration: {formatDuration(job.createdAt)}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* Job History */}
            <div className="card">
                <div className="card-header">
                    <h3 className="card-title">📋 Job History</h3>
                </div>

                {jobs.length === 0 ? (
                    <div className="empty-state">
                        <div className="icon">📭</div>
                        <h3>No Jobs Yet</h3>
                        <p>Start scanning a PDF to see jobs here</p>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="table">
                            <thead>
                                <tr>
                                    <th>Status</th>
                                    <th>File</th>
                                    <th>Progress</th>
                                    <th>Recipes Found</th>
                                    <th>Duration</th>
                                    <th>Started</th>
                                </tr>
                            </thead>
                            <tbody>
                                {jobs.map(job => (
                                    <tr key={job.id}>
                                        <td>
                                            <span style={{ color: getStatusColor(job.status) }}>
                                                {getStatusIcon(job.status)} {job.status}
                                            </span>
                                        </td>
                                        <td>
                                            <span className="font-medium">{job.filename || 'Unknown'}</span>
                                        </td>
                                        <td>
                                            {job.current} / {job.total}
                                        </td>
                                        <td>
                                            <span className="tag tag-primary">{job.resultCount}</span>
                                        </td>
                                        <td>
                                            {formatDuration(job.createdAt, job.completedAt)}
                                        </td>
                                        <td className="text-muted">
                                            {new Date(job.createdAt).toLocaleString()}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    )
}
