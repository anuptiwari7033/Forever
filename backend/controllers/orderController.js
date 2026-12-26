import orderModel from "../models/orderModel.js";
import productModel from "../models/productModel.js";
import userModel from "../models/userModel.js";
import Stripe from "stripe";

//GLOBAL VARIABLES
const currency = "usd";
const deliveryCharges = 10;

//GET WAY INITIALIZE
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY);

// Prices sent by the browser can be edited, so rebuild the order from the
// database and only trust the product id, size and quantity.
export const buildOrder = async (items) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Your cart is empty");
  }

  const products = await productModel.find({ _id: { $in: items.map((i) => i._id) } });
  const byId = new Map(products.map((p) => [p._id.toString(), p]));

  const orderItems = items.map((item) => {
    const product = byId.get(String(item._id));
    const quantity = Number(item.quantity);
    if (!product) throw new Error("A product in your cart is no longer available");
    if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Invalid quantity");
    return { ...item, name: product.name, price: product.price, quantity };
  });

  const subtotal = orderItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
  return { items: orderItems, amount: subtotal + deliveryCharges };
};

// PLACING ORDERS USING COD
export const placeOrder = async (req, res) => {
  try {
    const { userId, address } = req.body;
    const { items, amount } = await buildOrder(req.body.items);

    const orderData = {
      userId,
      items,
      address,
      amount,
      paymentMethod: "COD",
      payment: false,
      date: Date.now(),
    };

    const newOrder = new orderModel(orderData);
    await newOrder.save();

    await userModel.findByIdAndUpdate(userId, { cartData: {} });

    res.json({ success: true, message: "Order Placed" });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

// PLACING ORDERS USING STRIPE
export const placeOrderStripe = async (req, res) => {
  try {
    const { userId, address } = req.body;
    const { items, amount } = await buildOrder(req.body.items);

    const { origin } = req.headers;

    const orderData = {
      userId,
      items,
      address,
      amount,
      paymentMethod: "Stripe",
      payment: false,
      date: Date.now(),
    };

    const newOrder = new orderModel(orderData);
    await newOrder.save();

    const line_items = items.map((item) => ({
      price_data: {
        currency: currency,
        product_data: {
          name: item.name,
        },
        unit_amount: Math.round(item.price * 100),
      },
      quantity: item.quantity,
    }));

    line_items.push({
      price_data: {
        currency: currency,
        product_data: {
          name: "Delivery Charges",
        },
        unit_amount: deliveryCharges * 100,
      },
      quantity: 1,
    });

    const session = await stripe.checkout.sessions.create({
      success_url: `${origin}/verify?success=true&orderId=${newOrder._id}`,
      cancel_url: `${origin}/verify?success=false&orderId=${newOrder._id}`,
      line_items,
      mode: "payment",
    });

    newOrder.stripeSessionId = session.id;
    await newOrder.save();

    res.json({ success: true, session_url: session.url });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

//VERIFY STRIPE
// The "success" value in the return URL can be typed by anyone, so ask Stripe
// whether the session was really paid.
export const verifyStripe = async (req, res) => {
  const { orderId, success, userId } = req.body;

  try {
    const order = await orderModel.findOne({ _id: orderId, userId });
    if (!order) {
      return res.json({ success: false, message: "Order not found" });
    }
    if (order.payment) {
      return res.json({ success: true });
    }

    const session = order.stripeSessionId
      ? await stripe.checkout.sessions.retrieve(order.stripeSessionId)
      : null;

    if (session?.payment_status === "paid") {
      await orderModel.findByIdAndUpdate(orderId, { payment: true });
      await userModel.findByIdAndUpdate(userId, { cartData: {} });
      return res.json({ success: true });
    }

    // cancelled checkout: remove only this user's own unpaid Stripe order
    if (success !== "true" && order.paymentMethod === "Stripe") {
      await orderModel.findByIdAndDelete(orderId);
    }
    res.json({ success: false, message: "Payment was not completed" });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

// PLACING ORDERS USING RAZORPAY
export const placeOrderRazorpay = async (req, res) => {
  res.status(501).json({ success: false, message: "Razorpay is not available yet" });
};

//ALL ORDERS DATA FOR ADMIN PANEL
export const allOrders = async (req, res) => {
  try {
    const orders = await orderModel.find();
    res.json({ success: true, orders });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

//USER ORDERS DATA FOR FRONTEND
export const userOrders = async (req, res) => {
  try {
    const { userId } = req.body;

    const orders = await orderModel.find({ userId });

    res.json({ success: true, orders });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};

//UPDATE ORDER STATUS FROM ADMIN PANEL
export const updateStatus = async (req, res) => {
  try {
    const { orderId, status } = req.body;

    await orderModel.findByIdAndUpdate(orderId, { status });

    res.json({ success: true, message: "Status updated" });
  } catch (error) {
    console.log(error);
    res.json({ success: false, message: error.message });
  }
};
