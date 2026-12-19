/* Server state without react-query: the app has exactly one query
 * (getState) and everything else was an invalidation bus. This is
 * that, plainly: useServerState fetches getState (one retry, like
 * the old QueryClient config), invalidateServerState() refetches it
 * and resolves when the fresh state is in. Refetches keep the
 * previous data on screen — no loading flash, same as before. */
import { useCallback, useEffect, useRef, useState } from "react";
import { api, type ApiResponse } from "../api";

export type ServerState = ApiResponse<typeof api, "getState">;

type Refetcher = () => Promise<void>;
const refetchers = new Set<Refetcher>();

/** Refetch getState everywhere it is mounted; resolves after. */
export function invalidateServerState(): Promise<void> {
  return Promise.all([...refetchers].map((r) => r())).then(() => undefined);
}

export function useServerState(): {
  data: ServerState | undefined;
  isPending: boolean;
  isError: boolean;
  refetch: () => Promise<void>;
} {
  const [data, setData] = useState<ServerState | undefined>(undefined);
  const [isPending, setIsPending] = useState(true);
  const [isError, setIsError] = useState(false);
  const inFlight = useRef<Promise<void> | null>(null);

  const refetch = useCallback((): Promise<void> => {
    if (inFlight.current) return inFlight.current;
    const run = (async () => {
      try {
        let state: ServerState;
        try {
          state = await api.getState({});
        } catch {
          state = await api.getState({}); // one retry, as before
        }
        setData(state);
        setIsError(false);
      } catch {
        setIsError(true);
      } finally {
        setIsPending(false);
        inFlight.current = null;
      }
    })();
    inFlight.current = run;
    return run;
  }, []);

  useEffect(() => {
    refetchers.add(refetch);
    void refetch();
    return () => {
      refetchers.delete(refetch);
    };
  }, [refetch]);

  return { data, isPending, isError, refetch };
}

/** useMutation, minus the library: pending flag + success/error. */
export function useAsyncAction<Args, Result>(opts: {
  mutationFn: (args: Args) => Promise<Result>;
  onSuccess?: (result: Result, args: Args) => void | Promise<void>;
  onError?: (error: unknown) => void;
}): {
  mutate: (args: Args) => void;
  mutateAsync: (args: Args) => Promise<Result>;
  isPending: boolean;
} {
  const [isPending, setIsPending] = useState(false);
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const mutateAsync = useCallback(async (args: Args): Promise<Result> => {
    setIsPending(true);
    try {
      const result = await optsRef.current.mutationFn(args);
      await optsRef.current.onSuccess?.(result, args);
      return result;
    } catch (e) {
      optsRef.current.onError?.(e);
      throw e;
    } finally {
      setIsPending(false);
    }
  }, []);
  const mutate = useCallback(
    (args: Args) => {
      void mutateAsync(args).catch(() => {});
    },
    [mutateAsync],
  );
  return { mutate, mutateAsync, isPending };
}
