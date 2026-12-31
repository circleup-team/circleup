import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useAuth } from '../../shared/auth/index.ts';
import { isFlagOn } from '../../shared/flags/index.ts';
import { createE2eeClient, type E2eeClient } from './e2eeClient.ts';
import { createE2eeStore } from './e2eeStore.ts';
import { computeSafetyNumber } from './keyBackup.ts';
import { createMlsEngine, type MlsEngine } from './mlsEngine.ts';

export interface E2eeContextValue {
  enabled: boolean;
  ready: boolean;
  deviceId: string | null;
  signaturePublicKey: string | null;
  error: string | null;
  engine: MlsEngine | null;
  client: E2eeClient | null;
  createBackup: (passphrase: string) => Promise<{ version: number; updatedAt: string }>;
  restoreBackup: (passphrase: string) => Promise<boolean>;
  computeContactSafetyNumber: (peerUserId: string) => Promise<string | null>;
  computeGroupSafetyNumber: (groupId: string) => Promise<string | null>;
}

const DISABLED_VALUE: E2eeContextValue = {
  enabled: false,
  ready: false,
  deviceId: null,
  signaturePublicKey: null,
  error: null,
  engine: null,
  client: null,
  createBackup: async () => {
    throw new Error('End-to-end encryption is disabled');
  },
  restoreBackup: async () => false,
  computeContactSafetyNumber: async () => null,
  computeGroupSafetyNumber: async () => null,
};

const E2eeContext = createContext<E2eeContextValue>(DISABLED_VALUE);
const sharedStore = createE2eeStore();

export function E2eeProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated, user, authorizedFetch, apiBaseUrl } = useAuth();
  const enabled = isFlagOn('FEATURE_E2EE') && isAuthenticated && Boolean(user?.id);
  const userId = user?.id ?? null;

  const client = useMemo(
    () => (enabled ? createE2eeClient(authorizedFetch, apiBaseUrl) : null),
    [enabled, authorizedFetch, apiBaseUrl],
  );
  const engine = useMemo(
    () => (enabled && userId && client ? createMlsEngine({ userId, client, store: sharedStore }) : null),
    [enabled, userId, client],
  );

  const [state, setState] = useState<{
    ready: boolean;
    deviceId: string | null;
    signaturePublicKey: string | null;
    error: string | null;
  }>({ ready: false, deviceId: null, signaturePublicKey: null, error: null });

  useEffect(() => {
    if (!engine) {
      setState({ ready: false, deviceId: null, signaturePublicKey: null, error: null });
      return;
    }
    let cancelled = false;
    engine
      .ensureInitialized()
      .then((device) => {
        if (!cancelled) {
          setState({
            ready: true,
            deviceId: device.deviceId,
            signaturePublicKey: device.signaturePublicKeyB64,
            error: null,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setState({
            ready: false,
            deviceId: null,
            signaturePublicKey: null,
            error: err instanceof Error ? err.message : 'Unable to initialize end-to-end encryption',
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [engine]);

  const createBackup = useCallback(
    async (passphrase: string) => {
      if (!engine) throw new Error('Encryption is not ready yet');
      return engine.createBackup(passphrase);
    },
    [engine],
  );

  const restoreBackup = useCallback(
    async (passphrase: string) => {
      if (!engine) throw new Error('Encryption is not ready yet');
      const ok = await engine.restoreBackup(passphrase);
      if (ok) {
        const device = await engine.getDevice();
        if (device) {
          setState({
            ready: true,
            deviceId: device.deviceId,
            signaturePublicKey: device.signaturePublicKeyB64,
            error: null,
          });
        }
      }
      return ok;
    },
    [engine],
  );

  const computeContactSafetyNumber = useCallback(
    async (peerUserId: string) => {
      if (!client || !state.signaturePublicKey) return null;
      const peerDevices = await client.listUserDevices(peerUserId);
      const myDevices = await client.listMyDevices();
      const myKeys = myDevices.map((d) => d.signaturePublicKey);
      const peerKeys = peerDevices.map((d) => d.signaturePublicKey);
      if (myKeys.length === 0 || peerKeys.length === 0) return null;
      return computeSafetyNumber(myKeys, peerKeys);
    },
    [client, state.signaturePublicKey],
  );

  const computeGroupSafetyNumber = useCallback(
    async (groupId: string) => {
      if (!client) return null;
      const groupDevices = await client.listGroupDevices(groupId);
      if (groupDevices.length === 0) return null;
      const own = groupDevices.filter((d) => d.userId === userId).map((d) => d.signaturePublicKey);
      const others = groupDevices.filter((d) => d.userId !== userId).map((d) => d.signaturePublicKey);
      return computeSafetyNumber(own.length > 0 ? own : groupDevices.map((d) => d.signaturePublicKey), others);
    },
    [client, userId],
  );

  const value = useMemo<E2eeContextValue>(
    () => ({
      enabled,
      ready: state.ready,
      deviceId: state.deviceId,
      signaturePublicKey: state.signaturePublicKey,
      error: state.error,
      engine,
      client,
      createBackup,
      restoreBackup,
      computeContactSafetyNumber,
      computeGroupSafetyNumber,
    }),
    [enabled, state, engine, client, createBackup, restoreBackup, computeContactSafetyNumber, computeGroupSafetyNumber],
  );

  return <E2eeContext value={value}>{children}</E2eeContext>;
}

export function useE2ee(): E2eeContextValue {
  return useContext(E2eeContext);
}
