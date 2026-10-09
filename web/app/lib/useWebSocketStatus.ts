import { useCallback, useEffect, useRef, useState } from "react";
import { defaultBackoffMs } from "./chatViewStream.ts";

export type SocketStatus = "connecting" | "live" | "error";

interface SocketHandlers {
  binaryType?: BinaryType;
  onOpen?: (ws: WebSocket) => void;
  /** `fail` marks an application-level error from the server: shows the message and stops reconnecting. */
  onMessage: (evt: MessageEvent, fail: (message: string | null) => void) => void;
}

/**
 * A WebSocket that reconnects with capped backoff after a transport drop, and starts over when
 * `url` changes. Pass null to stay disconnected.
 */
export function useWebSocketStatus(url: string | null, handlers: SocketHandlers) {
  const [status, setStatus] = useState<SocketStatus>("connecting");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    if (!url) return;
    setStatus("connecting");
    setErrorMessage(null);
    let stopped = false;
    let fatal = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const fail = (message: string | null) => {
      fatal = true;
      setErrorMessage(message);
      setStatus("error");
    };

    function connect() {
      const ws = new WebSocket(url!);
      if (handlersRef.current.binaryType) ws.binaryType = handlersRef.current.binaryType;
      wsRef.current = ws;
      ws.onopen = () => {
        setErrorMessage(null);
        setStatus("live");
        handlersRef.current.onOpen?.(ws);
      };
      ws.onmessage = (evt) => {
        // Reset on traffic, not on open: a server that accepts then closes immediately keeps backing off.
        attempt = 0;
        handlersRef.current.onMessage(evt, fail);
      };
      ws.onclose = () => {
        if (stopped || fatal) return;
        setStatus("error");
        timer = setTimeout(connect, defaultBackoffMs(attempt++));
      };
    }
    connect();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [url]);

  const send = useCallback((data: string | ArrayBufferLike | Blob | ArrayBufferView) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) wsRef.current.send(data);
  }, []);

  return { status, errorMessage, send };
}
