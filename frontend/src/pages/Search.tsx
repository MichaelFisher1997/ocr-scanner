import { useState } from 'react'
import { API_BASE } from '../config'

interface SearchResult {
    id: string
    title: string
    description?: string | null
    tags?: string[]
    pageNumber?: number
    sourcePdf?: string
    similarity?: number
}

export default function Search() {
    const [query, setQuery] = useState('')
    const [searchType, setSearchType] = useState<'text' | 'vector'>('text')
    const [results, setResults] = useState<SearchResult[]>([])
    const [loading, setLoading] = useState(false)
    const [searched, setSearched] = useState(false)

    const handleSearch = async (e: React.FormEvent) => {
        e.preventDefault()
        if (!query.trim()) return

        setLoading(true)
        setSearched(true)

        try {
            const res = await fetch(
                `${API_BASE}/api/search?q=${encodeURIComponent(query)}&type=${searchType}`
            )
            const data = await res.json()
            setResults(data.results || [])
        } catch (error) {
            console.error('Search failed:', error)
            setResults([])
        } finally {
            setLoading(false)
        }
    }

    return (
        <div>
            <div className="page-header">
                <h2>Search Recipes</h2>
                <p>Find recipes by text or semantic similarity</p>
            </div>

            {/* Search Form */}
            <div className="card mb-4">
                <form onSubmit={handleSearch}>
                    <div className="flex gap-3 mb-3">
                        <div className="search-box" style={{ flex: 1 }}>
                            <span className="icon">🔍</span>
                            <input
                                type="text"
                                className="input"
                                placeholder="Search for recipes..."
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                            />
                        </div>
                        <button type="submit" className="btn btn-primary" disabled={loading}>
                            {loading ? '...' : 'Search'}
                        </button>
                    </div>

                    <div className="flex gap-4">
                        <label className="flex items-center gap-2" style={{ cursor: 'pointer' }}>
                            <input
                                type="radio"
                                name="searchType"
                                checked={searchType === 'text'}
                                onChange={() => setSearchType('text')}
                            />
                            <span>Text Search</span>
                            <span className="text-muted text-sm">(matches title/description)</span>
                        </label>
                        <label className="flex items-center gap-2" style={{ cursor: 'pointer' }}>
                            <input
                                type="radio"
                                name="searchType"
                                checked={searchType === 'vector'}
                                onChange={() => setSearchType('vector')}
                            />
                            <span>Semantic Search</span>
                            <span className="text-muted text-sm">(AI-powered similarity)</span>
                        </label>
                    </div>
                </form>
            </div>

            {/* Results */}
            {loading ? (
                <div className="loading">
                    <div className="spinner"></div>
                    <p>Searching...</p>
                </div>
            ) : searched ? (
                results.length === 0 ? (
                    <div className="card">
                        <div className="empty-state">
                            <div className="icon">🔍</div>
                            <h3>No results found</h3>
                            <p>Try a different search term</p>
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="flex justify-between items-center mb-3">
                            <span className="text-muted">Found {results.length} recipe(s)</span>
                            {searchType === 'vector' && (
                                <span className="tag tag-primary">Semantic Search</span>
                            )}
                        </div>

                        <div className="table-container">
                            <table>
                                <thead>
                                    <tr>
                                        <th>Recipe</th>
                                        <th>Source</th>
                                        <th>Tags</th>
                                        {searchType === 'vector' && <th>Similarity</th>}
                                    </tr>
                                </thead>
                                <tbody>
                                    {results.map(result => (
                                        <tr key={result.id}>
                                            <td>
                                                <div>
                                                    <strong>{result.title}</strong>
                                                    {result.description && (
                                                        <p className="text-muted text-sm" style={{ marginTop: '4px' }}>
                                                            {result.description.substring(0, 100)}...
                                                        </p>
                                                    )}
                                                </div>
                                            </td>
                                            <td>
                                                <span className="text-muted">
                                                    {result.sourcePdf || 'Unknown'}
                                                    {result.pageNumber && ` • p.${result.pageNumber}`}
                                                </span>
                                            </td>
                                            <td>
                                                <div className="tags">
                                                    {result.tags?.slice(0, 3).map(tag => (
                                                        <span key={tag} className="tag">{tag}</span>
                                                    ))}
                                                </div>
                                            </td>
                                            {searchType === 'vector' && (
                                                <td>
                                                    <span className="tag tag-primary">
                                                        {((result.similarity || 0) * 100).toFixed(1)}%
                                                    </span>
                                                </td>
                                            )}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </>
                )
            ) : (
                <div className="card">
                    <div className="empty-state">
                        <div className="icon">💡</div>
                        <h3>Start searching</h3>
                        <p>Enter a search term to find recipes</p>
                    </div>
                </div>
            )}
        </div>
    )
}
