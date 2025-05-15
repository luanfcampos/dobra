import type { MappedError } from '../lib/errors.ts'

interface ErrorToastProps {
  error: MappedError
  onClose: () => void
}

export function ErrorToast({ error, onClose }: ErrorToastProps) {
  return (
    <div className="error-toast" role="alert" style={{
      position: 'fixed',
      top: '16px',
      right: '16px',
      zIndex: 1000,
      maxWidth: '400px',
      padding: '16px',
      background: '#FF467A',
      border: '2px solid #111111',
      boxShadow: '8px 8px 0 #111111',
      color: '#111111',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
        <div>
          <p style={{ fontWeight: 700, margin: '0 0 8px', fontFamily: '"Fira Sans Condensed", "Fira Sans", "Arial Narrow", sans-serif', textTransform: 'uppercase', fontSize: '13px', letterSpacing: '0.08em' }}>
            Erro
          </p>
          <p style={{ margin: 0, fontSize: '14px' }}>{error.message}</p>
        </div>
        <button
          onClick={onClose}
          style={{
            background: 'none',
            border: '2px solid #111111',
            color: '#111111',
            fontFamily: '"Fira Sans Condensed", "Fira Sans", "Arial Narrow", sans-serif',
            fontSize: '13px',
            fontWeight: 700,
            padding: '4px 8px',
            cursor: 'pointer',
            lineHeight: 1,
          }}
          aria-label="Fechar"
        >
          ✕
        </button>
      </div>
    </div>
  )
}