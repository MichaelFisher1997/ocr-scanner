import { useState, useEffect } from 'react'
import { API_BASE } from '../config'

interface Recipe {
    id: string
    title: string
    description?: string | null
    ingredients?: any[]
    instructions?: any[]
    tags?: string[]
    pageNumber?: number | null
    sourcePdf?: string | null
    extractedAt?: string
}

interface PdfFile {
    name: string
    s3Key: string
    size: number
    pageCount: number
    modified: string
}

interface PageScan {
    pageNumber: number
    pageType: 'recipe' | 'cover' | 'toc' | 'photo' | 'intro' | 'index' | 'blank' | 'other' | 'error'
    recipeId?: string | null
    errorMessage?: string | null
}

export default function Library() {
    const [pdfs, setPdfs] = useState<PdfFile[]>([])
    const [selectedPdf, setSelectedPdf] = useState<PdfFile | null>(null)
    const [recipes, setRecipes] = useState<Recipe[]>([])
    const [pageScans, setPageScans] = useState<PageScan[]>([])
    const [loading, setLoading] = useState(true)
    const [loadingRecipes, setLoadingRecipes] = useState(false)
    const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null)
    const [editMode, setEditMode] = useState(false)
    const [editForm, setEditForm] = useState<Recipe | null>(null)
    const [showOnlyRecipes, setShowOnlyRecipes] = useState(false)
    const [filterType, setFilterType] = useState<string>('all')

    useEffect(() => {
        fetchPdfs()
    }, [])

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

    const selectPdf = async (pdf: PdfFile) => {
        setSelectedPdf(pdf)
        setRecipes([])
        setPageScans([])
        setLoadingRecipes(true)

        try {
            // Fetch page count if needed
            if (pdf.pageCount === 0) {
                const infoRes = await fetch(`${API_BASE}/api/pdf/${encodeURIComponent(pdf.name)}`)
                const infoData = await infoRes.json()
                if (infoData.pageCount) {
                    pdf = { ...pdf, pageCount: infoData.pageCount }
                    setSelectedPdf(pdf)
                }
            }

            // Fetch recipes and page scans in parallel
            const [recipesRes, scansRes] = await Promise.all([
                fetch(`${API_BASE}/api/recipes/by-pdf/${encodeURIComponent(pdf.name)}`),
                fetch(`${API_BASE}/api/page-scans/${encodeURIComponent(pdf.name)}`)
            ])

            const recipesData = await recipesRes.json()
            const scansData = await scansRes.json()

            setRecipes(recipesData.recipes || [])
            setPageScans(scansData.scans || [])
        } catch (error) {
            console.error('Failed to fetch recipes:', error)
        } finally {
            setLoadingRecipes(false)
        }
    }

    const getRecipeForPage = (page: number): Recipe | undefined => {
        return recipes.find(r => r.pageNumber === page)
    }

    const getPageScan = (page: number): PageScan | undefined => {
        return pageScans.find(s => s.pageNumber === page)
    }

    const getPageTypeInfo = (page: number): { icon: string; label: string; color: string } => {
        const scan = getPageScan(page)
        if (!scan) return { icon: '❓', label: 'Not scanned', color: 'var(--text-muted)' }

        switch (scan.pageType) {
            case 'recipe': return { icon: '🍕', label: 'Recipe', color: 'var(--success)' }
            case 'cover': return { icon: '📕', label: 'Cover', color: 'var(--accent-primary)' }
            case 'toc': return { icon: '📑', label: 'Table of Contents', color: 'var(--accent-secondary)' }
            case 'photo': return { icon: '📷', label: 'Photo', color: 'var(--info)' }
            case 'intro': return { icon: '📜', label: 'Introduction', color: 'var(--text-secondary)' }
            case 'index': return { icon: '🔤', label: 'Index', color: 'var(--text-secondary)' }
            case 'blank': return { icon: '⬜', label: 'Blank', color: 'var(--text-muted)' }
            case 'error': return { icon: '❌', label: 'Error', color: 'var(--danger)' }
            case 'other': return { icon: '📄', label: 'Other', color: 'var(--text-muted)' }
            default: return { icon: '❓', label: 'Unknown', color: 'var(--text-muted)' }
        }
    }

    const handleView = (recipe: Recipe) => {
        setSelectedRecipe(recipe)
        setEditMode(false)
    }

    const handleEdit = (recipe: Recipe) => {
        setEditForm({ ...recipe })
        setSelectedRecipe(recipe)
        setEditMode(true)
    }

    const handleSave = async () => {
        if (!editForm) return

        try {
            const res = await fetch(`${API_BASE}/api/recipes/${editForm.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(editForm)
            })

            if (res.ok) {
                if (selectedPdf) {
                    selectPdf(selectedPdf)
                }
                setSelectedRecipe(null)
                setEditMode(false)
            }
        } catch (error) {
            console.error('Failed to save recipe:', error)
        }
    }

    const closeModal = () => {
        setSelectedRecipe(null)
        setEditMode(false)
        setEditForm(null)
    }

    const pagesWithRecipes = recipes.length
    const totalPages = selectedPdf?.pageCount || 0

    // Get pages to display based on filter
    const getAllPages = () => Array.from({ length: totalPages }, (_, i) => i + 1)

    const pagesToShow = (() => {
        const allPages = getAllPages()
        if (filterType === 'all') {
            return showOnlyRecipes
                ? allPages.filter(p => getPageScan(p)?.pageType === 'recipe')
                : allPages
        }
        return allPages.filter(p => getPageScan(p)?.pageType === filterType)
    })()

    if (loading) {
        return (
            <div className="loading">
                <div className="spinner"></div>
                <p>Loading library...</p>
            </div>
        )
    }

    return (
        <div>
            <div className="page-header">
                <h2>📚 Library</h2>
                <p>Browse scanned PDFs and their extracted recipes</p>
            </div>

            <div className="grid" style={{ gridTemplateColumns: '300px 1fr', gap: '1.5rem' }}>
                {/* PDF List */}
                <div className="card" style={{ height: 'fit-content', maxHeight: 'calc(100vh - 200px)', overflow: 'auto' }}>
                    <div className="card-header">
                        <h3 className="card-title">PDFs</h3>
                    </div>
                    {pdfs.length === 0 ? (
                        <div className="empty-state">
                            <p className="text-muted">No PDFs uploaded</p>
                        </div>
                    ) : (
                        <div className="space-y-2">
                            {pdfs.map(pdf => (
                                <button
                                    key={pdf.s3Key}
                                    style={{
                                        width: '100%',
                                        textAlign: 'left',
                                        padding: '12px',
                                        borderRadius: 'var(--radius-md)',
                                        background: selectedPdf?.s3Key === pdf.s3Key
                                            ? 'var(--accent-primary)'
                                            : 'var(--bg-tertiary)',
                                        border: selectedPdf?.s3Key === pdf.s3Key
                                            ? '2px solid var(--accent-primary)'
                                            : '2px solid transparent',
                                        cursor: 'pointer',
                                        color: 'var(--text-primary)',
                                        transition: 'all 0.2s ease'
                                    }}
                                    onClick={() => selectPdf(pdf)}
                                >
                                    <div style={{
                                        fontWeight: 600,
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap',
                                        color: selectedPdf?.s3Key === pdf.s3Key ? '#fff' : 'var(--text-primary)'
                                    }}>
                                        📄 {pdf.name}
                                    </div>
                                    <div style={{
                                        fontSize: '0.85rem',
                                        color: selectedPdf?.s3Key === pdf.s3Key ? 'rgba(255,255,255,0.8)' : 'var(--text-secondary)'
                                    }}>
                                        {(pdf.size / 1024 / 1024).toFixed(1)} MB
                                    </div>
                                </button>
                            ))}
                        </div>
                    )}
                </div>

                {/* Page Grid */}
                <div className="card">
                    {!selectedPdf ? (
                        <div className="empty-state">
                            <div className="icon">👈</div>
                            <h3>Select a PDF</h3>
                            <p>Choose a PDF to view its pages and recipes</p>
                        </div>
                    ) : loadingRecipes ? (
                        <div className="empty-state">
                            <div className="spinner"></div>
                            <p>Loading pages...</p>
                        </div>
                    ) : (
                        <>
                            <div className="card-header">
                                <div>
                                    <h3 className="card-title">{selectedPdf.name}</h3>
                                    <div className="flex gap-3 mt-2 flex-wrap items-center">
                                        <span className="tag tag-primary">
                                            🍕 {pagesWithRecipes} recipes
                                        </span>
                                        <span className="tag" style={{ background: 'var(--bg-secondary)' }}>
                                            📄 {totalPages} pages
                                        </span>
                                        <span className="tag" style={{ background: pageScans.length > 0 ? 'var(--success)' : 'var(--warning)', color: '#fff' }}>
                                            {pageScans.length > 0 ? `✓ ${pageScans.length} scanned` : '⏳ Not scanned'}
                                        </span>

                                        {/* Filter by page type */}
                                        <select
                                            value={filterType}
                                            onChange={(e) => setFilterType(e.target.value)}
                                            className="input"
                                            style={{ fontSize: '0.85rem', padding: '4px 8px' }}
                                        >
                                            <option value="all">All pages</option>
                                            <option value="recipe">🍕 Recipes only</option>
                                            <option value="cover">📕 Covers</option>
                                            <option value="toc">📑 Table of Contents</option>
                                            <option value="photo">📷 Photos</option>
                                            <option value="intro">📜 Introduction</option>
                                            <option value="error">❌ Errors (rescan)</option>
                                            <option value="blank">⬜ Blank</option>
                                            <option value="other">📄 Other</option>
                                        </select>

                                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.85rem', cursor: 'pointer' }}>
                                            <input
                                                type="checkbox"
                                                checked={showOnlyRecipes}
                                                onChange={(e) => setShowOnlyRecipes(e.target.checked)}
                                                disabled={filterType !== 'all'}
                                            />
                                            Recipes only
                                        </label>
                                    </div>
                                </div>
                            </div>

                            <div className="grid" style={{
                                gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                                gap: '1rem'
                            }}>
                                {pagesToShow.map(page => {
                                    const recipe = getRecipeForPage(page)
                                    const pageInfo = getPageTypeInfo(page)
                                    return (
                                        <div
                                            key={page}
                                            className="p-4 rounded-md"
                                            style={{
                                                background: 'var(--bg-tertiary)',
                                                border: `2px solid ${recipe ? 'var(--success)' : pageInfo.color}`,
                                                position: 'relative'
                                            }}
                                        >
                                            <div className="flex justify-between items-start mb-2">
                                                <span className="font-bold text-lg" style={{ color: 'var(--text-primary)' }}>
                                                    Page {page}
                                                </span>
                                                <span style={{ color: pageInfo.color, fontSize: '1.2rem' }}>
                                                    {pageInfo.icon}
                                                </span>
                                            </div>

                                            {recipe ? (
                                                <>
                                                    <h4 style={{
                                                        fontWeight: 500,
                                                        marginBottom: '8px',
                                                        overflow: 'hidden',
                                                        textOverflow: 'ellipsis',
                                                        whiteSpace: 'nowrap',
                                                        color: 'var(--text-primary)'
                                                    }}>
                                                        {recipe.title}
                                                    </h4>
                                                    <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginBottom: '12px' }}>
                                                        {recipe.ingredients?.length || 0} ingredients • {recipe.instructions?.length || 0} steps
                                                    </div>
                                                    <div className="flex gap-2">
                                                        <button className="btn btn-sm btn-secondary" onClick={() => handleView(recipe)}>
                                                            👁 View
                                                        </button>
                                                        <button className="btn btn-sm btn-secondary" onClick={() => handleEdit(recipe)}>
                                                            ✏️ Edit
                                                        </button>
                                                    </div>
                                                </>
                                            ) : (
                                                <div>
                                                    <div style={{
                                                        color: pageInfo.color,
                                                        fontSize: '0.9rem',
                                                        fontWeight: 500
                                                    }}>
                                                        {pageInfo.label}
                                                    </div>
                                                    {getPageScan(page)?.errorMessage && (
                                                        <div style={{
                                                            fontSize: '0.75rem',
                                                            marginTop: '4px',
                                                            color: 'var(--danger)',
                                                            overflow: 'hidden',
                                                            textOverflow: 'ellipsis',
                                                            whiteSpace: 'nowrap'
                                                        }}>
                                                            {getPageScan(page)?.errorMessage?.substring(0, 50)}...
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    )
                                })}
                            </div>
                        </>
                    )}
                </div>
            </div>

            {/* View/Edit Modal */}
            {selectedRecipe && (
                <div className="modal-overlay" onClick={closeModal}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '800px' }}>
                        <div className="modal-header">
                            <h3 className="modal-title">
                                {editMode ? 'Edit Recipe' : selectedRecipe.title}
                            </h3>
                            <button className="modal-close" onClick={closeModal}>×</button>
                        </div>
                        <div className="modal-body">
                            {editMode && editForm ? (
                                <div className="space-y-4">
                                    <div className="input-group">
                                        <label>Title</label>
                                        <input
                                            type="text"
                                            className="input"
                                            value={editForm.title}
                                            onChange={e => setEditForm({ ...editForm, title: e.target.value })}
                                        />
                                    </div>
                                    <div className="input-group">
                                        <label>Description</label>
                                        <textarea
                                            className="input"
                                            value={editForm.description || ''}
                                            onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                                            rows={3}
                                        />
                                    </div>
                                    <div className="input-group">
                                        <label>Tags (comma-separated)</label>
                                        <input
                                            type="text"
                                            className="input"
                                            value={editForm.tags?.join(', ') || ''}
                                            onChange={e => setEditForm({
                                                ...editForm,
                                                tags: e.target.value.split(',').map(t => t.trim()).filter(Boolean)
                                            })}
                                        />
                                    </div>
                                </div>
                            ) : (
                                <>
                                    {selectedRecipe.description && (
                                        <p className="text-secondary mb-4">{selectedRecipe.description}</p>
                                    )}

                                    <div className="tags mb-4">
                                        {selectedRecipe.tags?.map((tag: string) => (
                                            <span key={tag} className="tag tag-primary">{tag}</span>
                                        ))}
                                    </div>

                                    <div className="grid grid-2 gap-4">
                                        <div>
                                            <h4 className="font-bold mb-2">Ingredients</h4>
                                            <ul className="space-y-1">
                                                {selectedRecipe.ingredients?.map((ing: any, i: number) => (
                                                    <li key={i} className="text-sm">
                                                        • {ing.quantity} {ing.unit} {ing.name}
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                        <div>
                                            <h4 className="font-bold mb-2">Instructions</h4>
                                            <ol className="space-y-2">
                                                {selectedRecipe.instructions?.map((inst: any, i: number) => (
                                                    <li key={i} className="text-sm">
                                                        <strong>{i + 1}.</strong> {inst.text}
                                                    </li>
                                                ))}
                                            </ol>
                                        </div>
                                    </div>

                                    <div className="mt-4 pt-4 border-t text-sm text-muted">
                                        <p>📄 Source: {selectedRecipe.sourcePdf} • Page {selectedRecipe.pageNumber}</p>
                                        <p>📅 Extracted: {selectedRecipe.extractedAt ? new Date(selectedRecipe.extractedAt).toLocaleString() : 'N/A'}</p>
                                    </div>
                                </>
                            )}
                        </div>
                        <div className="modal-footer">
                            {editMode ? (
                                <>
                                    <button className="btn btn-secondary" onClick={() => setEditMode(false)}>
                                        Cancel
                                    </button>
                                    <button className="btn btn-primary" onClick={handleSave}>
                                        💾 Save
                                    </button>
                                </>
                            ) : (
                                <>
                                    <button className="btn btn-secondary" onClick={() => handleEdit(selectedRecipe)}>
                                        ✏️ Edit
                                    </button>
                                    <button className="btn btn-primary" onClick={closeModal}>
                                        Close
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    )
}
