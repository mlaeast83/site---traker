import { createRoot } from 'react-dom/client'
import './styles.css'
import App from './App.jsx'

// keep the browser's install prompt so the app can offer its own "install" button
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__installPrompt = e; dispatchEvent(new Event('installable')) })
addEventListener('appinstalled', () => { window.__installPrompt = null; dispatchEvent(new Event('installable')) })

createRoot(document.getElementById('root')).render(<App />)

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}))
}
