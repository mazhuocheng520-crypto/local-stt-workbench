import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { safeReadStorage, safeWriteStorage } from "./safe-storage";

export function readStoredStateValue<T>(key: string, initial: T, parser: (raw: string) => T) {
  const raw = safeReadStorage(key);
  if (raw == null) {
    return initial;
  }
  try {
    return parser(raw);
  } catch {
    return initial;
  }
}

export function useStoredState<T>(
  key: string,
  initial: T,
  parser: (raw: string) => T,
  serialize: (value: T) => string = String
): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState(initial);
  const hydratedRef = useRef(false);

  useEffect(() => {
    hydratedRef.current = true;
    setValue(readStoredStateValue(key, initial, parser));
  }, [initial, key, parser]);

  const setStoredValue = useCallback<Dispatch<SetStateAction<T>>>(
    (nextValue) => {
      setValue((current) => {
        const resolved =
          typeof nextValue === "function"
            ? (nextValue as (previous: T) => T)(current)
            : nextValue;
        if (hydratedRef.current) {
          safeWriteStorage(key, serialize(resolved));
        }
        return resolved;
      });
    },
    [key, serialize]
  );

  return [value, setStoredValue];
}
