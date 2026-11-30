import { useCallback, useEffect, useState } from "react";
import { apiRequest } from "../lib/api";

export default function useInference(apiBase) {
  const [health, setHealth] = useState(null);
  const [checking, setChecking] = useState(false);

  const refresh = useCallback(async () => {
    setChecking(true);
    try {
      setHealth(await apiRequest(apiBase, "/api/health"));
    } catch {
      setHealth(null);
    } finally {
      setChecking(false);
    }
  }, [apiBase]);

  useEffect(() => {
    let stopped = false;
    refresh();
    const timer = setInterval(() => {
      if (!stopped) refresh();
    }, 20000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [refresh]);

  return { health, checking, refresh };
}
