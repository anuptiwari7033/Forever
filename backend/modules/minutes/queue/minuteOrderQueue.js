import minuteOrderModel from "../models/minuteOrderModel.js";
import storeModel from "../models/storeModel.js";
import riderModel from "../../rider/models/riderModel.js";
import { getIO } from "../../../socket/ioInstance.js";
import {
  MINUTE_ORDER_STATUS,
  RIDER_STATUS,
  TRACKING_EVENTS,
} from "../../../constants/orderStatus.js";
import { getDistanceKm } from "../../tracking/services/geoService.js";
import { sendNotification } from "../../notification/services/notificationService.js";

// -------------------------------------------------------------------------
// In-memory, single-instance rider-assignment queue.
// Redis + BullMQ removed — this only runs correctly on ONE backend process.
// Public API is IDENTICAL to the old file, so callers (minuteOrderService.js,
// server.js) need zero changes.
//
// One in-memory queue PER STORE:
//   storeId -> { queue: [orderId...], processing: bool, timers: Map }
//
// Behaviour parity with the old BullMQ version:
//  - jobId = orderId (dedup)                                    (req 1, 12)
//  - one queue per store                                        (req 2)
//  - processed one order at a time per store → strict FIFO      (req 3, 12)
//  - offers to nearest ONLINE rider                              (req 4)
//  - no rider available → parked, retried after RETRY_DELAY_MS   (req 5, 13)
//  - rider frees up / comes online → assignNextStoreOrder()
//    re-checks parked orders immediately                         (req 4, 7)
//  - restart-safety comes from MongoDB (order status), not Redis  (req 13)
// -------------------------------------------------------------------------

const RETRY_DELAY_MS = 15000; // "no rider yet" re-check interval
const RACE_RETRY_DELAY_MS = 2000; // quick re-check after a write race

const storeStates = new Map(); // storeId -> { queue: [], processing: false, timers: Map }

const getState = (storeId) => {
  const key = storeId.toString();
  if (!storeStates.has(key)) {
    storeStates.set(key, { queue: [], processing: false, timers: new Map() });
  }
  return storeStates.get(key);
};

// ---- geo helper: nearest rider from a candidate list -------------------------
const findNearestRider = (targetLocation, riders = []) => {
  if (!targetLocation || !riders.length) return null;

  let nearest = null;
  let nearestDistance = Infinity;

  for (const rider of riders) {
    if (!rider.location || rider.location.lat == null) continue;
    const distance = getDistanceKm(targetLocation, rider.location);
    if (distance < nearestDistance) {
      nearestDistance = distance;
      nearest = rider;
    }
  }

  return nearest ? { rider: nearest, distanceKm: nearestDistance } : null;
};

// ---- socket helper -----------------------------------------------------------
const safeEmit = (room, event, payload) => {
  try {
    getIO().to(room).emit(event, payload);
  } catch (e) {
    // Socket.IO not initialized yet (e.g. one-off script) — safe to ignore.
  }
};

// -------------------------------------------------------------------------
// Core assignment logic — tries to offer ONE order to the nearest rider.
// Returns "offered" | "done" | "retry" (no rider yet) | "race" (lost an
// atomic update race, re-check almost immediately).
// -------------------------------------------------------------------------
const processAssignment = async (orderId, storeId) => {
  const order = await minuteOrderModel.findById(orderId);

  // Order gone / already handled → nothing to do.
  if (!order || order.status !== MINUTE_ORDER_STATUS.SEARCHING_RIDER) {
    return "done";
  }

  // Already offered to a rider and awaiting their Accept/Reject.
  if (order.pendingOfferRiderId) {
    return "done";
  }

  // Riders that already have a live offer for this store shouldn't get a 2nd one.
  const busyOfferOrders = await minuteOrderModel
    .find({
      storeId: order.storeId,
      status: MINUTE_ORDER_STATUS.SEARCHING_RIDER,
      pendingOfferRiderId: { $ne: null },
    })
    .select("pendingOfferRiderId");
  const ridersWithOffer = busyOfferOrders.map((o) => o.pendingOfferRiderId);

  // Only ONLINE riders of THIS store, minus anyone who already rejected it,      (req 9)
  // minus anyone already holding an offer.
  const availableRiders = await riderModel.find({
    storeId: order.storeId,
    status: RIDER_STATUS.ONLINE,
    _id: { $nin: [...(order.riderRejections || []), ...ridersWithOffer] },
  });

  const nearest = findNearestRider(order.storeLocation, availableRiders);

  // No rider available right now → caller will park it for a retry.             (req 5, 13)
  if (!nearest) {
    return "retry";
  }

  const targetRider = nearest.rider;

  // Atomic offer — guarantees a single order is offered to a single rider even
  // if multiple riders come online at once.                                     (req 12)
  const updatedOrder = await minuteOrderModel.findOneAndUpdate(
    {
      _id: order._id,
      status: MINUTE_ORDER_STATUS.SEARCHING_RIDER,
      pendingOfferRiderId: null,
      riderAccepted: false,
      riderId: null,
      riderRejections: { $nin: [targetRider._id] },
    },
    { pendingOfferRiderId: targetRider._id },
    { new: true }
  );

  // Someone else grabbed it between our read and write → re-check very soon.
  if (!updatedOrder) {
    return "race";
  }

  // Ride request popup to the chosen rider (manual Accept/Reject — unchanged).   (req 4, 7)
  safeEmit(`rider:${targetRider._id.toString()}`, TRACKING_EVENTS.NEW_ORDER, updatedOrder);

  await sendNotification({
    recipientType: "rider",
    recipientId: targetRider._id.toString(),
    title: "New Forever Minutes order",
    message:
      targetRider.location?.lat != null
        ? `Pickup at store, ${nearest.distanceKm.toFixed(1)} km away.`
        : "A new nearby order is available.",
    orderId: order._id.toString(),
  });

  await emitStorePendingCount(storeId);
  return "offered";
};

// -------------------------------------------------------------------------
// Drains a store's queue one order at a time (mirrors old Worker
// concurrency:1 → strict FIFO, no duplicate assignment).
// -------------------------------------------------------------------------
const drainQueue = async (storeId) => {
  const state = getState(storeId);
  if (state.processing) return; // already draining — don't run twice in parallel
  state.processing = true;

  try {
    while (state.queue.length) {
      const orderId = state.queue.shift();
      let result;
      try {
        result = await processAssignment(orderId, storeId);
      } catch (e) {
        console.error(`[queue] processAssignment failed for order ${orderId}:`, e.message);
        result = "retry"; // treat unexpected errors like a transient failure  (req 14)
      }

      if (result === "retry" || result === "race") {
        scheduleRetry(orderId, storeId, result === "race" ? RACE_RETRY_DELAY_MS : RETRY_DELAY_MS);
      }
    }
  } finally {
    state.processing = false;
  }
};

const scheduleRetry = (orderId, storeId, delay) => {
  const state = getState(storeId);
  if (state.timers.has(orderId)) return; // already scheduled, don't double-park
  const timer = setTimeout(() => {
    state.timers.delete(orderId);
    if (!state.queue.includes(orderId)) state.queue.push(orderId);
    drainQueue(storeId);
  }, delay);
  state.timers.set(orderId, timer);
};

// -------------------------------------------------------------------------
// Pending-count broadcasting (store dashboard + rider "Pending Orders: X")
// Still derived straight from MongoDB — same as before, queue state was
// never the source of truth for this.
// -------------------------------------------------------------------------
export const getStorePendingCount = async (storeId) => {
  try {
    return await minuteOrderModel.countDocuments({
      storeId,
      status: MINUTE_ORDER_STATUS.SEARCHING_RIDER,
    });
  } catch (e) {
    console.error("[queue] getStorePendingCount failed:", e.message);
    return 0;
  }
};

export const emitStorePendingCount = async (storeId) => {
  const count = await getStorePendingCount(storeId);
  const payload = { storeId: storeId.toString(), pendingCount: count };

  safeEmit(`store:${storeId}`, "store-pending-count-update", payload);

  try {
    const riders = await riderModel
      .find({
        storeId,
        status: { $in: [RIDER_STATUS.ONLINE, RIDER_STATUS.ON_DELIVERY] },
      })
      .select("_id");
    riders.forEach((rider) =>
      safeEmit(`rider:${rider._id.toString()}`, "store-pending-count-update", payload)
    );
  } catch (e) {
    console.error("[queue] emitStorePendingCount rider fan-out failed:", e.message);
  }

  return count;
};

// -------------------------------------------------------------------------
// Public API (signatures kept identical so existing callers don't change)
// -------------------------------------------------------------------------

// Add a new order to its store's queue.                                         (req 1)
export const addOrderToQueue = async (orderId, storeId) => {
  const id = orderId.toString();
  const state = getState(storeId);
  if (!state.queue.includes(id) && !state.timers.has(id)) {
    state.queue.push(id); // jobId = orderId → can never be queued twice        (req 12)
  }
  drainQueue(storeId); // fire-and-forget, same as BullMQ's async processing
  await emitStorePendingCount(storeId);
};

// Remove an order from the queue (rider accepted / order cancelled).
export const removeOrderFromQueue = async (orderId, storeId) => {
  const id = orderId.toString();
  const state = getState(storeId);
  state.queue = state.queue.filter((oid) => oid !== id);
  const timer = state.timers.get(id);
  if (timer) {
    clearTimeout(timer);
    state.timers.delete(id);
  }
  await emitStorePendingCount(storeId);
};

// "Wake up" a store's parked orders so they get re-checked for riders now.
// Called when a rider goes online or finishes a delivery.                       (req 4, 7)
export const assignNextStoreOrder = async (storeId) => {
  const state = getState(storeId);
  for (const [orderId, timer] of [...state.timers.entries()]) {
    clearTimeout(timer);
    state.timers.delete(orderId);
    if (!state.queue.includes(orderId)) state.queue.push(orderId);
  }
  drainQueue(storeId);
  await emitStorePendingCount(storeId);
  return null;
};

// -------------------------------------------------------------------------
// Startup recovery: after a backend restart, re-enqueue every order that's
// still waiting for a rider. Survival across restarts comes from MongoDB
// (order.status), not from Redis persistence — so this still works.            (req 13)
// -------------------------------------------------------------------------
export const resumePendingQueues = async () => {
  try {
    const allStores = await storeModel.find({}).select("_id");

    for (const store of allStores) {
      const storeId = store._id.toString();
      getState(storeId); // creates in-memory state

      const waitingOrders = await minuteOrderModel
        .find({
          storeId,
          status: MINUTE_ORDER_STATUS.SEARCHING_RIDER,
          pendingOfferRiderId: null,
        })
        .select("_id storeId");

      for (const order of waitingOrders) {
        await addOrderToQueue(order._id, order.storeId);
      }
    }

    if (allStores.length) {
      console.log(`[queue] resumed rider-assignment queues for ${allStores.length} store(s)`);
    }
  } catch (e) {
    console.error("[queue] resumePendingQueues failed:", e.message);
  }
};

// Graceful shutdown — just clear pending timers, nothing external to close.
export const closeAllQueues = async () => {
  for (const state of storeStates.values()) {
    for (const timer of state.timers.values()) clearTimeout(timer);
    state.timers.clear();
    state.queue = [];
  }
};

export default {
  addOrderToQueue,
  removeOrderFromQueue,
  getStorePendingCount,
  emitStorePendingCount,
  assignNextStoreOrder,
  resumePendingQueues,
  closeAllQueues,
};