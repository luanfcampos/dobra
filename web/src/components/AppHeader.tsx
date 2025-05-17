import type { Route } from '../lib/routes.ts'

interface AppHeaderProps {
  current: Route
  onLogout: () => void
}

export function AppHeader({ current, onLogout }: AppHeaderProps) {
  return (
    <header className="app-header">
      <div className="header-inner">
        <a className="brand" href="#/home" aria-label="Dobra, início">
          <span className="brand-name">dobra</span>
          <span className="brand-desc">carteira de simulação</span>
        </a>
        <nav className="app-nav" aria-label="Navegação da carteira">
          <a href="#/home" aria-current={current === 'home' ? 'page' : undefined}>Início</a>
          <a href="#/statement" aria-current={current === 'statement' ? 'page' : undefined}>Extrato</a>
          <a href="#/accounts" aria-current={current === 'accounts' ? 'page' : undefined}>Contas e chaves</a>
          <button type="button" className="navlink" onClick={onLogout}>Sair</button>
        </nav>
      </div>
    </header>
  )
}
