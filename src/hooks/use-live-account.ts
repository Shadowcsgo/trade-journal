"use client";

import { useEffect, useState } from "react";
import {
  fetchLiveAccount,
  fetchPositions,
  type LiveAccount,
} from "@/data/jupiter-live";
import type { LivePosition } from "@/core/live/jupiter";

const POLL_MS = 30_000;

/** Polls the wallet's live Jupiter positions and token balances. Undefined address → nothing fetched. */
export function useLiveAccount(address: string | undefined) {
  const [state, setState] = useState<{
    address?: string;
    data?: LiveAccount;
    error?: string;
  }>({});

  useEffect(() => {
    if (!address) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () =>
      fetchLiveAccount(address)
        .then((data) => !cancelled && setState({ address, data }))
        .catch(
          (e: Error) =>
            !cancelled &&
            setState((s) => ({
              address,
              data: s.address === address ? s.data : undefined,
              error: e.message,
            })),
        )
        .finally(() => {
          if (!cancelled) timer = setTimeout(tick, POLL_MS);
        });
    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [address]);

  const cur = address && state.address === address ? state : undefined;
  return {
    enabled: !!address,
    loading: !!address && !cur,
    data: cur?.data,
    error: cur?.error,
  };
}

/** Polls only the open perp positions of a wallet (lighter than useLiveAccount). */
export function usePositions(address: string) {
  const [state, setState] = useState<{
    address: string;
    data?: LivePosition[];
    error?: string;
  }>();
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () =>
      fetchPositions(address)
        .then((data) => !cancelled && setState({ address, data }))
        .catch(
          (e: Error) =>
            !cancelled &&
            setState((s) => ({
              address,
              data: s?.address === address ? s.data : undefined,
              error: e.message,
            })),
        )
        .finally(() => {
          if (!cancelled) timer = setTimeout(tick, POLL_MS);
        });
    tick();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [address]);
  return state?.address === address ? state : undefined;
}
