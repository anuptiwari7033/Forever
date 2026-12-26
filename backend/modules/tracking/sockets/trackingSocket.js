import jwt from "jsonwebtoken";
import minuteOrderModel from "../../minutes/models/minuteOrderModel.js";
import {
  acceptOrder,
  rejectOrder,
  markArrivedAtStore,
  pickupOrder,
  markDelivered,
  updateRiderLiveLocation,
} from "../../minutes/services/minuteOrderService.js";
import { TRACKING_EVENTS } from "../../../constants/orderStatus.js";

// Rider actions need a socket that identified itself with a valid rider token.
const requireRider = (socket) => {
  if (!socket.riderId) throw new Error("Rider is not authenticated");
  return socket.riderId;
};

// Only the customer who ordered, the assigned rider and the admin may follow an order.
const canFollowOrder = async (orderId, token) => {
  const decoded = jwt.verify(token, process.env.JWT_SECRET);
  // the admin token is a signed string, see middleware/adminAuth.js
  if (typeof decoded === "string") {
    return decoded === process.env.ADMIN_EMAIL + process.env.ADMIN_PASSWORD;
  }
  if (!decoded.id) return false;
  if (!decoded.role) return !!(await minuteOrderModel.exists({ _id: orderId, userId: decoded.id }));
  if (decoded.role === "rider") {
    return !!(await minuteOrderModel.exists({ _id: orderId, riderId: decoded.id }));
  }
  return false;
};

// Registers all Forever Minutes tracking events on a connected socket.
// Called once per socket from socket/index.js.
const registerTrackingSocket = (io, socket) => {
  socket.on(TRACKING_EVENTS.JOIN_ORDER, async ({ orderId, token } = {}) => {
    try {
      if (!orderId || !(await canFollowOrder(orderId, token))) throw new Error();
      socket.join(`order:${orderId}`);
    } catch {
      socket.emit("error", { message: "You cannot follow this order" });
    }
  });

  socket.on(TRACKING_EVENTS.LEAVE_ORDER, ({ orderId } = {}) => {
    if (!orderId) return;
    socket.leave(`order:${orderId}`);
  });

  // Emitted by the rider app on every navigator.geolocation.watchPosition tick.
  socket.on(TRACKING_EVENTS.LOCATION_UPDATE, async ({ orderId, lat, lng } = {}) => {
    try {
      const riderId = requireRider(socket);
      await updateRiderLiveLocation({ orderId, riderId, lat, lng });
    } catch (e) {
      socket.emit("error", { message: e.message });
    }
  });

  socket.on(TRACKING_EVENTS.ACCEPT_ORDER, async ({ orderId } = {}) => {
    try {
      const riderId = requireRider(socket);
      const order = await acceptOrder(orderId, riderId);
      socket.emit(TRACKING_EVENTS.ACCEPT_ORDER, { success: true, order });
    } catch (e) {
      socket.emit(TRACKING_EVENTS.ACCEPT_ORDER, { success: false, message: e.message });
    }
  });

  socket.on("reject-order", async ({ orderId } = {}) => {
    try {
      const riderId = requireRider(socket);
      const order = await rejectOrder(orderId, riderId);
      socket.emit("reject-order", { success: true, order });
    } catch (e) {
      socket.emit("reject-order", { success: false, message: e.message });
    }
  });

  socket.on("arrived-at-store", async ({ orderId } = {}) => {
    try {
      const riderId = requireRider(socket);
      const order = await markArrivedAtStore(orderId, riderId);
      socket.emit("arrived-at-store", { success: true, order });
    } catch (e) {
      socket.emit("arrived-at-store", { success: false, message: e.message });
    }
  });

  socket.on(TRACKING_EVENTS.PICKUP_ORDER, async ({ orderId } = {}) => {
    try {
      const riderId = requireRider(socket);
      const order = await pickupOrder(orderId, riderId);
      socket.emit(TRACKING_EVENTS.PICKUP_ORDER, { success: true, order });
    } catch (e) {
      socket.emit(TRACKING_EVENTS.PICKUP_ORDER, { success: false, message: e.message });
    }
  });

  socket.on(TRACKING_EVENTS.DELIVERED_ORDER, async ({ orderId } = {}) => {
    try {
      const riderId = requireRider(socket);
      const order = await markDelivered(orderId, riderId);
      socket.emit(TRACKING_EVENTS.DELIVERED_ORDER, { success: true, order });
    } catch (e) {
      socket.emit(TRACKING_EVENTS.DELIVERED_ORDER, { success: false, message: e.message });
    }
  });
};

export default registerTrackingSocket;
