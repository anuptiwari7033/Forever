// Run with: npm test
// Models are stubbed, so no database, Redis or Stripe account is needed.
import test, { mock } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import jwt from "jsonwebtoken";
import { io as connect } from "socket.io-client";

process.env.JWT_SECRET = "test-secret";
process.env.STRIPE_SECRET_KEY = "sk_test_placeholder";

const { default: Stripe } = await import("stripe");
const { default: orderModel } = await import("../models/orderModel.js");
const { default: productModel } = await import("../models/productModel.js");
const { default: userModel } = await import("../models/userModel.js");
const { default: minuteOrderModel } = await import("../modules/minutes/models/minuteOrderModel.js");
const { default: riderModel } = await import("../modules/rider/models/riderModel.js");
const { buildOrder, verifyStripe } = await import("../controllers/orderController.js");
const { releaseCancelledOrder } = await import("../modules/minutes/services/minuteOrderService.js");
const { default: authUser } = await import("../middleware/auth.js");
const { default: initSocket } = await import("../socket/index.js");

const reply = () => ({ body: null, json(b) { this.body = b; return this; }, status() { return this; } });
const id = (n) => String(n).padStart(24, "0");

test.afterEach(() => mock.restoreAll());

test("order total uses database prices, not the browser's", async () => {
  mock.method(productModel, "find", async () => [{ _id: id(1), name: "Shirt", price: 100 }]);
  const { items, amount } = await buildOrder([{ _id: id(1), price: 1, quantity: 2, size: "M" }]);
  assert.equal(items[0].price, 100);
  assert.equal(items[0].size, "M");
  assert.equal(amount, 210); // 2 x 100 + 10 delivery
});

test("order rejects unknown products and bad quantities", async () => {
  mock.method(productModel, "find", async () => [{ _id: id(1), name: "Shirt", price: 100 }]);
  await assert.rejects(buildOrder([{ _id: id(2), quantity: 1 }]), /no longer available/);
  await assert.rejects(buildOrder([{ _id: id(1), quantity: -3 }]), /Invalid quantity/);
  await assert.rejects(buildOrder([]), /empty/);
});

const verifyWith = async (paymentStatus, success) => {
  const sessions = Object.getPrototypeOf(new Stripe("sk_test_placeholder").checkout.sessions);
  mock.method(sessions, "retrieve", async () => ({ payment_status: paymentStatus }));
  mock.method(orderModel, "findOne", async () => ({ payment: false, stripeSessionId: "cs_1", paymentMethod: "Stripe" }));
  const paid = mock.method(orderModel, "findByIdAndUpdate", async () => {});
  const removed = mock.method(orderModel, "findByIdAndDelete", async () => {});
  mock.method(userModel, "findByIdAndUpdate", async () => {});
  const res = reply();
  await verifyStripe({ body: { orderId: id(1), userId: id(9), success } }, res);
  return { ok: res.body.success, paid: paid.mock.callCount(), removed: removed.mock.callCount() };
};

test("a typed success=true does not mark an unpaid order as paid", async () => {
  assert.deepEqual(await verifyWith("unpaid", "true"), { ok: false, paid: 0, removed: 0 });
});

test("a session Stripe reports as paid is accepted", async () => {
  assert.deepEqual(await verifyWith("paid", "true"), { ok: true, paid: 1, removed: 0 });
});

test("rider and admin tokens cannot act as a customer", async () => {
  for (const payload of [{ id: id(5), role: "rider" }, "admin@example.compassword"]) {
    const next = mock.fn();
    await authUser({ headers: { token: jwt.sign(payload, "test-secret") }, body: {} }, reply(), next);
    assert.equal(next.mock.callCount(), 0);
  }
  const req = { headers: { token: jwt.sign({ id: id(9) }, "test-secret") }, body: {} };
  const next = mock.fn();
  await authUser(req, reply(), next);
  assert.equal(next.mock.callCount(), 1);
  assert.equal(req.body.userId, id(9));
});

test("cancelling an accepted order frees its rider", async () => {
  mock.method(minuteOrderModel, "countDocuments", async () => 0);
  mock.method(riderModel, "find", () => ({ select: async () => [] }));
  const freed = mock.method(riderModel, "findOneAndUpdate", async () => {});
  await releaseCancelledOrder({ _id: id(1), storeId: id(2), riderId: id(5) });
  assert.deepEqual(freed.mock.calls[0].arguments[1], { status: "online", currentOrderId: null });
});

test("live location needs a real rider token and uses the id inside it", async (t) => {
  const server = http.createServer();
  const io = initSocket(server);
  await new Promise((r) => server.listen(0, r));
  const socket = connect(`http://localhost:${server.address().port}`, { transports: ["websocket"] });
  t.after(() => { socket.close(); io.close(); });

  let lookup;
  const seen = new Promise((r) => {
    mock.method(minuteOrderModel, "findOne", async (q) => { lookup = q; r(); return null; });
  });
  const nextError = () => new Promise((r) => socket.once("error", (e) => r(e.message)));
  await new Promise((r) => socket.once("connect", r));

  let error = nextError();
  socket.emit("location-update", { orderId: id(1), riderId: id(5), lat: 1, lng: 1 });
  assert.match(await error, /not authenticated/);

  error = nextError();
  socket.emit("rider-connected", { riderId: id(5), token: jwt.sign({ id: id(9) }, "test-secret") });
  assert.match(await error, /Invalid rider token/);

  socket.emit("rider-connected", { riderId: id(6), token: jwt.sign({ id: id(5), role: "rider" }, "test-secret") });
  socket.emit("location-update", { orderId: id(1), riderId: id(6), lat: 1, lng: 1 });
  await seen;
  assert.deepEqual(lookup, { _id: id(1), riderId: id(5) });
});
