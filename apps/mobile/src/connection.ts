import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { AppState } from "react-native";
import * as Device from "expo-device";
import * as Haptics from "expo-haptics";
import { PROTOCOL_VERSION, type ClientFrame, type PairingInfo, type ServerFrame } from "@deckhand/protocol";
import { chatReducer, initialChat } from "./chat";

export type ConnectionStatus = "connecting" | "connected" | "offline" | "rejected";

const deviceName = Device.deviceName ?? Device.modelName ?? "iPhone";

function parseFrame(raw: unknown): ServerFrame | null {
  if (typeof raw !== "string") return null;
  try {
    const data: unknown = JSON.parse(raw);
    return typeof data === "object" && data !== null && typeof (data as { type?: unknown }).type === "string"
      ? (data as ServerFrame)
      : null;
  } catch {
    return null;
  }
}

/**
 * Keeps a WebSocket open to the paired Mac. It reconnects with backoff, and
 * right away when the app comes back to the foreground.
 */
export function useDeckhand(pairing: PairingInfo) {
  const [chat, dispatch] = useReducer(chatReducer, initialChat);
  const [status, setStatus] = useState<ConnectionStatus>("connecting");
  const [rejection, setRejection] = useState<string | null>(null);
  const socket = useRef<WebSocket | null>(null);
  const retry = useRef<{ timer: ReturnType<typeof setTimeout> | null; delay: number }>({ timer: null, delay: 1000 });
  const stopped = useRef(false);

  const connect = useCallback(() => {
    if (stopped.current) return;
    if (retry.current.timer) clearTimeout(retry.current.timer);
    retry.current.timer = null;
    socket.current?.close();

    setStatus("connecting");
    const ws = new WebSocket(`ws://${pairing.host}:${pairing.port}`);
    socket.current = ws;

    ws.onopen = () => {
      const hello: ClientFrame = { type: "hello", protocol: PROTOCOL_VERSION, token: pairing.token, deviceName };
      ws.send(JSON.stringify(hello));
    };

    ws.onmessage = (message) => {
      const frame = parseFrame(message.data);
      if (!frame) return;
      if (frame.type === "welcome") {
        setStatus("connected");
        retry.current.delay = 1000;
      }
      if (frame.type === "agent_event" && frame.event.type === "approval_request") {
        // A nudge so you notice the Mac is waiting on you.
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      }
      dispatch({ type: "frame", frame });
    };

    ws.onclose = (event) => {
      if (socket.current !== ws) return; // An older socket we already replaced.
      socket.current = null;
      if (event.code === 4001 || event.code === 4002) {
        // Wrong or changed pairing code, or an old app version. Retrying won't help.
        setStatus("rejected");
        setRejection(event.reason || "The Mac refused the connection.");
        return;
      }
      setStatus("offline");
      const delay = retry.current.delay;
      retry.current.delay = Math.min(delay * 2, 8000);
      retry.current.timer = setTimeout(connect, delay);
    };
  }, [pairing]);

  useEffect(() => {
    stopped.current = false;
    connect();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && socket.current === null && !stopped.current) {
        retry.current.delay = 1000;
        connect();
      }
    });
    return () => {
      stopped.current = true;
      sub.remove();
      if (retry.current.timer) clearTimeout(retry.current.timer);
      const ws = socket.current;
      socket.current = null;
      ws?.close();
    };
  }, [connect]);

  const sendFrame = useCallback((frame: ClientFrame): boolean => {
    const ws = socket.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(frame));
    return true;
  }, []);

  const send = useCallback(
    (text: string): boolean => {
      const trimmed = text.trim();
      if (!trimmed || !sendFrame({ type: "user_message", text: trimmed })) return false;
      dispatch({ type: "sent", text: trimmed });
      return true;
    },
    [sendFrame],
  );

  const answer = useCallback(
    (callId: string, approved: boolean) => {
      if (sendFrame({ type: "approval_response", callId, approved })) {
        dispatch({ type: "answered", callId, approved });
      }
    },
    [sendFrame],
  );

  const reset = useCallback(() => {
    sendFrame({ type: "reset" });
    dispatch({ type: "reset" });
  }, [sendFrame]);

  return { chat, status, rejection, send, answer, reset, reconnect: connect };
}
