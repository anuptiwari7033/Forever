import { Server } from "socket.io";
import jwt from "jsonwebtoken";
import { setIO } from "./ioInstance.js";
import registerTrackingSocket from "../modules/tracking/sockets/trackingSocket.js";

// Initializes Socket.IO on top of the existing HTTP server.
const initSocket = (httpServer) => {
  const io = new Server(httpServer, {
    cors: { origin: "*" },
  });

  setIO(io);

  io.on("connection", (socket) => {
    console.log(`Socket connected: ${socket.id}`);

    // Each client proves who it is with its JWT. The id always comes from the
    // verified token, never from an id sent in the message.
    const identify = (role, token) => {
      try {
        const decoded = jwt.verify(token, process.env.JWT_SECRET);
        const tokenRole = decoded.role || "customer";
        if (!decoded.id || tokenRole !== role) throw new Error("wrong role");
        socket.role = role;
        socket.join(`${role}:${decoded.id}`);
        return decoded.id;
      } catch (e) {
        socket.emit("error", { message: `Invalid ${role} token` });
        return null;
      }
    };

    socket.on("customer-connected", ({ token } = {}) => {
      socket.userId = identify("customer", token);
    });

    socket.on("rider-connected", ({ token } = {}) => {
      socket.riderId = identify("rider", token);
    });

    socket.on("store-connected", ({ token } = {}) => {
      socket.storeId = identify("store", token);
    });

    registerTrackingSocket(io, socket);

    socket.on("disconnect", () => {
      console.log(`Socket disconnected: ${socket.id}`);
    });
  });

  return io;
};

export default initSocket;
