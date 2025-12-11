import { useState } from 'react'
import './App.css'
import './index.css'
import Sidebar from './components/Sidebar'
import Dashboard from './pages/Dashboard'
import ScanPdf from './pages/ScanPdf'
import Recipes from './pages/Recipes'
import Search from './pages/Search'

export type Page = 'dashboard' | 'scan' | 'recipes' | 'search'

function App() {
  const [currentPage, setCurrentPage] = useState<Page>('dashboard')

  const renderPage = () => {
    switch (currentPage) {
      case 'dashboard':
        return <Dashboard />
      case 'scan':
        return <ScanPdf />
      case 'recipes':
        return <Recipes />
      case 'search':
        return <Search />
      default:
        return <Dashboard />
    }
  }

  return (
    <div className="app">
      <Sidebar currentPage={currentPage} onNavigate={setCurrentPage} />
      <main className="main-content">
        {renderPage()}
      </main>
    </div>
  )
}

export default App
