import { StatusBadge } from '@/components/StatusBadge';
import { FIELD_APP_INFO } from '@/domain/environment';

interface AppHeaderProps {
  readonly isOnline: boolean;
}

export function AppHeader({ isOnline }: AppHeaderProps) {
  return (
    <header className="app-header">
      <div>
        <h1 className="app-header__title">{FIELD_APP_INFO.name}</h1>
        <p className="app-header__subtitle">{FIELD_APP_INFO.phase}</p>
      </div>
      <StatusBadge
        label={isOnline ? 'Online' : 'Offline'}
        tone={isOnline ? 'ok' : 'warn'}
      />
    </header>
  );
}
