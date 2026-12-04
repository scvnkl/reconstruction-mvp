// Подписи сцены (drei Html) монтируются после первого кадра холста. В первом кадре R3F ещё переподключает
// корень событий: подпись, смонтированная сразу, пересоздаёт свой корень React, а старый корень потом
// пытается снять уже снятый узел (NotFoundError: removeChild). Поэтому все Html сцены — внутри этой обёртки.
import { type ReactNode, useEffect, useState } from "react";

export function AfterFirstFrame({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setReady(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return ready ? <>{children}</> : null;
}
