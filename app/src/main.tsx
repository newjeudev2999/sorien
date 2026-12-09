import { createRoot } from 'react-dom/client'
import '@fontsource-variable/funnel-display'
import '@fontsource-variable/funnel-sans'
import './styles.css'
import { App } from './App'
import { store } from './store'
void store.start()
createRoot(document.getElementById('root')!).render(<App />)
