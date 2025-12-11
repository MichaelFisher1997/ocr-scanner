# OCR Scanner Frontend

This is the React frontend for the OCR Scanner application.

## Project Structure

*   `src/pages/`: Main application pages (Dashboard, ScanPdf, Recipes, Search)
*   `src/components/`: Reusable components (Sidebar)
*   `src/App.tsx`: Main router and layout
*   `src/index.css`: Global styles (dark mode theme)

## Getting Started

1.  Start the backend server (from project root):
    ```bash
    bun run server.ts
    ```
    (Ensure `PORT` env var matches what frontend expects, default is 3001, currently set to 3002 in dev)

2.  Start the frontend (from `frontend/` directory):
    ```bash
    npm run dev
    ```

3.  Open http://localhost:5173

## Features

*   **Dashboard**: Overview of your recipe collection stats.
*   **Scan PDFs**: Browse folders, select PDFs, and choose specific pages to scan. AI extracts recipes automatically.
*   **Recipes**: View, edit, and delete extracted recipes.
*   **Search**:
    *   **Text Search**: Standard title/content search.
    *   **Semantic Search**: AI-powered search enabling queries like "healthy breakfast with eggs" even if those exact words aren't in the title.
