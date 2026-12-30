import { createRoot } from 'react-dom/client'
import { App } from './App'
import './style.css'
import './devices.css'
import './mobile.css'

createRoot(document.getElementById('root')!).render(<App />)

if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => console.warn('无法注册离线提示页', error))
}
