import { Component, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import Admin from './Admin.jsx'

const isAdmin = window.location.pathname.replace(/\/+$/, '') === '/admin'

// Shows the error on screen instead of leaving a blank white page.
class ErrorBoundary extends Component {
  state = { error: null }

  static getDerivedStateFromError(error) {
    return { error }
  }

  componentDidCatch(error, info) {
    console.error('Dashboard crashed:', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div style={{ padding: 32, fontFamily: 'system-ui, sans-serif', color: '#1e2a44' }}>
        <h1 style={{ fontSize: 22 }}>The dashboard hit an error</h1>
        <pre style={{ whiteSpace: 'pre-wrap', background: '#f3f4f8', padding: 16, borderRadius: 8 }}>
          {String(error?.stack || error)}
        </pre>
        <button
          onClick={() => {
            localStorage.removeItem('bioreactor-previous-changes')
            location.reload()
          }}
          style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid #c5cad6', cursor: 'pointer' }}
        >
          Clear saved data and reload
        </button>
      </div>
    )
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      {isAdmin ? <Admin /> : <App />}
    </ErrorBoundary>
  </StrictMode>,
)
