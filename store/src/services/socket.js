import { io } from "socket.io-client";

let socket = null;

export const getSocket = (backendUrl) => {
  if (!socket) {
    socket = io(backendUrl, { transports: ["websocket"], autoConnect: true });
  }
  return socket;
};

let currentToken = null;

export const identifyStore = (backendUrl, storeId, token) => {
  const s = getSocket(backendUrl);
  const firstTime = currentToken === null;
  currentToken = token;
  const identify = () => s.emit("store-connected", { storeId, token: currentToken });

  // identify now, and again whenever the socket reconnects
  if (firstTime) s.on("connect", identify);
  if (s.connected || !firstTime) identify();
};
