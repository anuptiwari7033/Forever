import couponModel from "../models/couponModel.js";
import minuteProductModel from "../models/minuteProductModel.js";

export const DELIVERY_FEE = 15;

// Returns the discount for a coupon, or throws with a message for the customer.
export const getCouponDiscount = async (code, orderAmount) => {
  const coupon = await couponModel.findOne({
    code: String(code || "").trim().toUpperCase(),
    isActive: true,
  });

  if (!coupon) throw new Error("Invalid coupon code");
  if (coupon.expiry < Date.now()) throw new Error("Coupon expired");
  if (orderAmount < coupon.minOrderAmount) {
    throw new Error(`Minimum order amount is ${coupon.minOrderAmount}`);
  }

  let discount =
    coupon.discountType === "percent"
      ? (orderAmount * coupon.discountValue) / 100
      : coupon.discountValue;
  if (coupon.maxDiscount) discount = Math.min(discount, coupon.maxDiscount);

  return { discount: Math.min(discount, orderAmount), coupon };
};

// Prices and discounts sent by the browser can be edited, so work the order out
// from the database and only trust the product ids, quantities and coupon code.
export const priceMinuteOrder = async ({ storeId, items }) => {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("Your cart is empty");
  }

  const products = await minuteProductModel.find({
    _id: { $in: items.map((i) => i.productId) },
    storeId,
    isAvailable: true,
  });
  const byId = new Map(products.map((p) => [p._id.toString(), p]));

  const pricedItems = items.map((item) => {
    const product = byId.get(String(item.productId));
    const quantity = Number(item.quantity);
    if (!product) throw new Error("A product in your cart is not available from this store");
    if (!Number.isInteger(quantity) || quantity < 1) throw new Error("Invalid quantity");
    return { productId: item.productId, name: product.name, price: product.price, quantity };
  });

  const subtotal = pricedItems.reduce((sum, i) => sum + i.price * i.quantity, 0);
  return { items: pricedItems, subtotal };
};

export const getMinuteOrderTotals = async (input) => {
  const { items, subtotal } = await priceMinuteOrder(input);
  const discount = input.couponCode
    ? (await getCouponDiscount(input.couponCode, subtotal)).discount
    : 0;

  return {
    items,
    discount,
    deliveryFee: DELIVERY_FEE,
    amount: Math.max(0, subtotal + DELIVERY_FEE - discount),
  };
};
