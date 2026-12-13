interface AppHeaderProps {
  readonly isOnline: boolean;
}

export function AppHeader({ isOnline }: AppHeaderProps) {
  return (
    <header className="app-header">
      <div className="app-header__brand">
        <div className="app-header__logo-wrap" aria-hidden="true">
          <img src="/field/icons/logo-mark.svg" alt="" className="app-header__logo" />
        </div>
        <div className="app-header__title-row">
          <span className="app-header__title">SiDANDI</span>
          <span className="app-header__tag">Field</span>
        </div>
      </div>
      <span className="conn-pill" role="status" aria-live="polite">
        <span
          className={isOnline ? 'status-dot status-dot--ok' : 'status-dot status-dot--warn'}
          aria-hidden="true"
        />
        {isOnline ? 'Online' : 'Offline'}
      </span>
    </header>
  );
}
