import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import ErrorBoundary from './components/ErrorBoundary.jsx';
import './styles.css';

const API = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

function reportClientError(payload) {
  try {
    fetch(`${API}/client-errors`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    // Ignore reporting failures
  }
}

window.addEventListener('error', (event) => {
  reportClientError({
    type: 'error',
    message: event.message,
    source: event.filename,
    line: event.lineno,
  });
});

window.addEventListener('unhandledrejection', (event) => {
  reportClientError({
    type: 'unhandledrejection',
    message: event.reason?.message || String(event.reason || 'Unhandled rejection'),
  });
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);