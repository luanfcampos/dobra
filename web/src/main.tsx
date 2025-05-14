import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'

function App() {
  return (
    <main className="min-h-screen bg-white p-8 text-neutral-900">
      <h1 className="text-3xl font-bold">Dobra</h1>
      <p className="mt-4">Simulação educacional, sem dinheiro real.</p>
    </main>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
