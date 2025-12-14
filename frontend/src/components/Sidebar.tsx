import type { Page } from '../App'

interface SidebarProps {
    currentPage: Page
    onNavigate: (page: Page) => void
}

export default function Sidebar({ currentPage, onNavigate }: SidebarProps) {
    const navItems: { id: Page; label: string; icon: string }[] = [
        { id: 'dashboard', label: 'Dashboard', icon: '📊' },
        { id: 'scan', label: 'Scan PDFs', icon: '📄' },
        { id: 'batch', label: 'Batch Scan', icon: '🚀' },
        { id: 'jobs', label: 'Jobs', icon: '⚙️' },
        { id: 'library', label: 'Library', icon: '📚' },
        { id: 'recipes', label: 'Recipes', icon: '🍕' },
        { id: 'search', label: 'Search', icon: '🔍' },
    ]

    return (
        <aside className="sidebar">
            <div className="sidebar-header">
                <span className="icon">📖</span>
                <h1>OCR Scanner</h1>
            </div>

            <nav>
                {navItems.map((item) => (
                    <button
                        key={item.id}
                        className={`nav-item ${currentPage === item.id ? 'active' : ''}`}
                        onClick={() => onNavigate(item.id)}
                    >
                        <span className="icon">{item.icon}</span>
                        <span>{item.label}</span>
                    </button>
                ))}
            </nav>
        </aside>
    )
}
