import type { ReactNode } from 'react';
import { Alert, Button, Spinner } from '../../components/ui/index.ts';

export interface ListStateProps {
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  children: ReactNode;
}

/** A list, or that it is loading or could not be loaded. */
export function ListState({ loading, error, onRetry, children }: ListStateProps) {
  if (error) {
    return (
      <Alert
        tone="danger"
        actions={
          <Button variant="secondary" onClick={onRetry}>
            Retry
          </Button>
        }
      >
        {error}
      </Alert>
    );
  }
  return loading ? <Spinner size="md" label="Loading..." /> : <>{children}</>;
}
