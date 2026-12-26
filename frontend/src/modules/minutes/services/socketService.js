import { io } from "socket.io-client";

let socket = null;

export const getSocket = (backendUrl) => {
  if (!socket) {
    socket = io(backendUrl, {
      transports: ["websocket"],
      autoConnect: true,
    });
  }
  return socket;
};

let currentToken = null;

export const identifyCustomer = (backendUrl, token) => {
  if (!token) return;

  const s = getSocket(backendUrl);
  const firstTime = currentToken === null;
  currentToken = token;
  const identify = () => s.emit("customer-connected", { token: currentToken });

  // identify now, and again whenever the socket reconnects
  if (firstTime) s.on("connect", identify);
  if (s.connected || !firstTime) identify();
};

export const joinOrderRoom = (backendUrl, orderId) => {
  const s = getSocket(backendUrl);

  s.emit("join-order", { orderId, token: localStorage.getItem("token") });

  return s;
};

export const leaveOrderRoom = (backendUrl, orderId) => {
  if (!socket) return;

  socket.emit("leave-order", { orderId });
};
