import { useState, useEffect } from 'react'
import { API_BASE } from '../config'

interface Ingredient {
    name: string
    quantity?: number | null
    unit?: string
}

interface Instruction {
    step: number
    text: string
}

interface Recipe {
    id: string
    title: string
    description?: string | null
    ingredients?: Ingredient[]
    instructions?: Instruction[]
    tags?: string[]
    pageNumber?: number | null
    sourcePdf?: string | null
    extractedAt?: string
}

export default function Recipes() {
    const [recipes, setRecipes] = useState<Recipe[]>([])
    const [loading, setLoading] = useState(true)
    const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null)
    const [editMode, setEditMode] = useState(false)
    const [editForm, setEditForm] = useState<Recipe | null>(null)

    useEffect(() => {
        fetchRecipes()
    }, [])

    const fetchRecipes = async () => {
        setLoading(true)
        try {
            const res = await fetch(`${API_BASE}/api/recipes`)
            const data = await res.json()
            setRecipes(data.recipes || [])
        } catch (error) {
            console.error('Failed to fetch recipes:', error)
        } finally {
            setLoading(false)
        }
    }

    const handleView = (recipe: Recipe) => {
        setSelectedRecipe(recipe)
        setEditMode(false)
    }

    const handleEdit = (recipe: Recipe) => {
        setEditForm({
            ...recipe,
            ingredients: recipe.ingredients || [],
            instructions: recipe.instructions || []
        })
        setEditMode(true)
        setSelectedRecipe(recipe)
    }

    const handleSave = async () => {
        if (!editForm) return

        // Clean up data before saving
        const cleanedForm = {
            ...editForm,
            // Re-index steps to ensure order
            instructions: editForm.instructions?.map((inst, idx) => ({
                ...inst,
                step: idx + 1
            }))
        }

        try {
            const res = await fetch(`${API_BASE}/api/recipes/${cleanedForm.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(cleanedForm)
            })

            if (res.ok) {
                await fetchRecipes()
                setSelectedRecipe(null)
                setEditMode(false)
            }
        } catch (error) {
            console.error('Failed to save recipe:', error)
        }
    }

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this recipe?')) return

        try {
            const res = await fetch(`${API_BASE}/api/recipes/${id}`, {
                method: 'DELETE'
            })

            if (res.ok) {
                await fetchRecipes()
                setSelectedRecipe(null)
            }
        } catch (error) {
            console.error('Failed to delete recipe:', error)
        }
    }

    const closeModal = () => {
        setSelectedRecipe(null)
        setEditMode(false)
        setEditForm(null)
    }

    // Ingredient Helpers
    const updateIngredient = (index: number, field: keyof Ingredient, value: any) => {
        if (!editForm?.ingredients) return
        const newIngredients = [...editForm.ingredients]
        newIngredients[index] = { ...newIngredients[index], [field]: value }
        setEditForm({ ...editForm, ingredients: newIngredients })
    }

    const removeIngredient = (index: number) => {
        if (!editForm?.ingredients) return
        const newIngredients = editForm.ingredients.filter((_, i) => i !== index)
        setEditForm({ ...editForm, ingredients: newIngredients })
    }

    const addIngredient = () => {
        if (!editForm) return
        const newIngredients = [...(editForm.ingredients || []), { name: '', quantity: 1, unit: '' }]
        setEditForm({ ...editForm, ingredients: newIngredients })
    }

    // Instruction Helpers
    const updateInstruction = (index: number, text: string) => {
        if (!editForm?.instructions) return
        const newInstructions = [...editForm.instructions]
        newInstructions[index] = { ...newInstructions[index], text }
        setEditForm({ ...editForm, instructions: newInstructions })
    }

    const removeInstruction = (index: number) => {
        if (!editForm?.instructions) return
        const newInstructions = editForm.instructions.filter((_, i) => i !== index)
        setEditForm({ ...editForm, instructions: newInstructions })
    }

    const addInstruction = () => {
        if (!editForm) return
        const nextStep = (editForm.instructions?.length || 0) + 1
        const newInstructions = [...(editForm.instructions || []), { step: nextStep, text: '' }]
        setEditForm({ ...editForm, instructions: newInstructions })
    }

    if (loading) {
        return (
            <div className="loading">
                <div className="spinner"></div>
                <p>Loading recipes...</p>
            </div>
        )
    }

    return (
        <div>
            <div className="page-header">
                <h2>Recipes</h2>
                <p>Manage your extracted recipes</p>
            </div>

            {recipes.length === 0 ? (
                <div className="card">
                    <div className="empty-state">
                        <div className="icon">🍕</div>
                        <h3>No recipes yet</h3>
                        <p>Scan some PDFs to extract recipes</p>
                    </div>
                </div>
            ) : (
                <div className="grid grid-3">
                    {recipes.map(recipe => (
                        <div key={recipe.id} className="recipe-card">
                            <div className="recipe-card-header">
                                <h4 className="recipe-card-title">{recipe.title}</h4>
                                <div className="tags">
                                    {recipe.tags?.slice(0, 3).map(tag => (
                                        <span key={tag} className="tag">{tag}</span>
                                    ))}
                                </div>
                            </div>
                            <div className="recipe-card-body">
                                <p className="text-muted text-sm">
                                    {recipe.ingredients?.length || 0} ingredients •
                                    {recipe.instructions?.length || 0} steps
                                </p>
                                {recipe.sourcePdf && (
                                    <p className="text-muted text-sm mt-2">
                                        📄 {recipe.sourcePdf} • Page {recipe.pageNumber}
                                    </p>
                                )}
                            </div>
                            <div className="recipe-card-footer">
                                <button className="btn btn-sm btn-secondary" onClick={() => handleView(recipe)}>
                                    👁 View
                                </button>
                                <div className="flex gap-2">
                                    <button className="btn btn-sm btn-secondary" onClick={() => handleEdit(recipe)}>
                                        ✏️ Edit
                                    </button>
                                    <button className="btn btn-sm btn-danger" onClick={() => handleDelete(recipe.id)}>
                                        🗑
                                    </button>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* View/Edit Modal */}
            {selectedRecipe && (
                <div className="modal-overlay" onClick={closeModal}>
                    <div className="modal" onClick={e => e.stopPropagation()} style={{ maxWidth: '900px' }}>
                        <div className="modal-header">
                            <h3 className="modal-title">
                                {editMode ? 'Edit Recipe' : selectedRecipe.title}
                            </h3>
                            <button className="modal-close" onClick={closeModal}>×</button>
                        </div>

                        <div className="modal-body">
                            {editMode && editForm ? (
                                <div className="flex flex-col gap-4">
                                    {/* Basic Info */}
                                    <div className="grid grid-2 gap-4">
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

                                    <div className="input-group">
                                        <label>Description</label>
                                        <textarea
                                            className="input"
                                            value={editForm.description || ''}
                                            onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                                            rows={2}
                                            style={{ minHeight: '60px' }}
                                        />
                                    </div>

                                    {/* Custom Ingredients Editor */}
                                    <div className="input-group">
                                        <div className="flex justify-between items-center mb-2">
                                            <label>Ingredients</label>
                                            <button type="button" className="btn btn-sm btn-secondary" onClick={addIngredient}>
                                                + Add Ingredient
                                            </button>
                                        </div>

                                        <div className="bg-tertiary p-3 rounded-md" style={{ background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)' }}>
                                            {(editForm.ingredients || []).map((ing, i) => (
                                                <div key={i} className="flex gap-2 mb-2 items-start">
                                                    <input
                                                        type="number"
                                                        className="input"
                                                        placeholder="Qty"
                                                        value={ing.quantity || ''}
                                                        onChange={e => updateIngredient(i, 'quantity', parseFloat(e.target.value) || 0)}
                                                        style={{ width: '80px' }}
                                                    />
                                                    <input
                                                        type="text"
                                                        className="input"
                                                        placeholder="Unit"
                                                        value={ing.unit || ''}
                                                        onChange={e => updateIngredient(i, 'unit', e.target.value)}
                                                        style={{ width: '100px' }}
                                                    />
                                                    <input
                                                        type="text"
                                                        className="input"
                                                        placeholder="Name"
                                                        value={ing.name}
                                                        onChange={e => updateIngredient(i, 'name', e.target.value)}
                                                        style={{ flex: 1 }}
                                                    />
                                                    <button
                                                        className="btn btn-icon btn-danger"
                                                        onClick={() => removeIngredient(i)}
                                                        title="Remove"
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            ))}
                                            {(!editForm.ingredients || editForm.ingredients.length === 0) && (
                                                <p className="text-muted text-center text-sm py-2">No ingredients added</p>
                                            )}
                                        </div>
                                    </div>

                                    {/* Custom Instructions Editor */}
                                    <div className="input-group">
                                        <div className="flex justify-between items-center mb-2">
                                            <label>Instructions</label>
                                            <button type="button" className="btn btn-sm btn-secondary" onClick={addInstruction}>
                                                + Add Step
                                            </button>
                                        </div>

                                        <div className="bg-tertiary p-3 rounded-md" style={{ background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)' }}>
                                            {(editForm.instructions || []).map((inst, i) => (
                                                <div key={i} className="flex gap-2 mb-2 items-start">
                                                    <div
                                                        className="flex items-center justify-center p-2 text-muted font-bold"
                                                        style={{ width: '30px', paddingTop: '12px' }}
                                                    >
                                                        {i + 1}.
                                                    </div>
                                                    <textarea
                                                        className="input"
                                                        placeholder="Step description..."
                                                        value={inst.text}
                                                        onChange={e => updateInstruction(i, e.target.value)}
                                                        rows={2}
                                                        style={{ minHeight: '60px' }}
                                                    />
                                                    <button
                                                        className="btn btn-icon btn-danger"
                                                        onClick={() => removeInstruction(i)}
                                                        style={{ marginTop: '0px' }}
                                                        title="Remove"
                                                    >
                                                        ✕
                                                    </button>
                                                </div>
                                            ))}
                                            {(!editForm.instructions || editForm.instructions.length === 0) && (
                                                <p className="text-muted text-center text-sm py-2">No instructions added</p>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    {selectedRecipe.description && (
                                        <p className="mb-4 text-secondary" style={{ fontSize: '1.05rem', lineHeight: '1.6' }}>
                                            {selectedRecipe.description}
                                        </p>
                                    )}

                                    <div className="tags mb-6">
                                        {selectedRecipe.tags?.map(tag => (
                                            <span key={tag} className="tag tag-primary">{tag}</span>
                                        ))}
                                    </div>

                                    <div className="grid grid-2 gap-4 mb-6">
                                        <div>
                                            <h4 className="mb-3 font-bold text-lg">Ingredients</h4>
                                            <ul className="space-y-2" style={{ listStyle: 'none', padding: 0 }}>
                                                {selectedRecipe.ingredients?.map((ing, i) => (
                                                    <li key={i} className="flex items-center gap-2 p-2 rounded-md" style={{ background: 'rgba(255,255,255,0.03)' }}>
                                                        <span className="text-accent-primary font-bold" style={{ minWidth: '20px' }}>•</span>
                                                        <span>
                                                            <strong className="text-primary">{ing.quantity} {ing.unit}</strong>{' '}
                                                            <span className="text-secondary">{ing.name}</span>
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        </div>
                                        <div>
                                            <h4 className="mb-3 font-bold text-lg">Instructions</h4>
                                            <div className="space-y-3">
                                                {selectedRecipe.instructions?.map((inst, i) => (
                                                    <div key={i} className="flex gap-3">
                                                        <div className="flex-shrink-0 w-8 h-8 rounded-full bg-tertiary flex items-center justify-center font-bold text-sm text-accent-primary border border-border">
                                                            {i + 1}
                                                        </div>
                                                        <p className="text-secondary mt-1">{inst.text}</p>
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="mt-6 pt-4 border-t border-border text-muted text-sm flex justify-between">
                                        <div>
                                            <p>📄 Source: {selectedRecipe.sourcePdf || 'Unknown'}</p>
                                            <p>📅 Extracted: {selectedRecipe.extractedAt ? new Date(selectedRecipe.extractedAt).toLocaleString() : 'N/A'}</p>
                                        </div>
                                        <div className="text-right">
                                            <p>📃 Page {selectedRecipe.pageNumber || 'N/A'}</p>
                                        </div>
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
                                        💾 Save Changes
                                    </button>
                                </>
                            ) : (
                                <>
                                    <button className="btn btn-secondary" onClick={() => handleEdit(selectedRecipe)}>
                                        ✏️ Edit
                                    </button>
                                    <button className="btn btn-danger" onClick={() => handleDelete(selectedRecipe.id)}>
                                        🗑 Delete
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
