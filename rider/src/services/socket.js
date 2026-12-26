import { io } from "socket.io-client";

let socket = null;

export const getSocket = (backendUrl) => {
  if (!socket) {
    socket = io(backendUrl, { transports: ["websocket"], autoConnect: true });
  }
  return socket;
};

let currentToken = null;

export const identifyRider = (backendUrl, riderId, token) => {
  const s = getSocket(backendUrl);
  const firstTime = currentToken === null;
  currentToken = token;
  const identify = () => s.emit("rider-connected", { riderId, token: currentToken });

  // identify now, and again whenever the socket reconnects
  if (firstTime) s.on("connect", identify);
  if (s.connected || !firstTime) identify();
};

export const joinOrderRoom = (backendUrl, orderId) => {
  const s = getSocket(backendUrl);
  s.emit("join-order", { orderId, token: localStorage.getItem("riderToken") });
  return s;
};

export const leaveOrderRoom = (backendUrl, orderId) => {
  if (!socket) return;
  socket.emit("leave-order", { orderId });
};

export const emitLocationUpdate = (backendUrl, orderId, riderId, lat, lng) => {
  const s = getSocket(backendUrl);
  s.emit("location-update", { orderId, riderId, lat, lng });
};
