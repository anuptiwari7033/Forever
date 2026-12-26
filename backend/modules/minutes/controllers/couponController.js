import couponModel from "../models/couponModel.js";
import { getCouponDiscount } from "../services/pricingService.js";

export const applyCoupon = async (req, res) => {
  try {
    const { code, orderAmount } = req.body;
    const { discount, coupon } = await getCouponDiscount(code, Number(orderAmount));
    res.json({ success: true, discount, coupon });
  } catch (e) {
    res.json({ success: false, message: e.message });
  }
};

export const createCoupon = async (req, res) => {
  try {
    const { code, discountType, discountValue, minOrderAmount, maxDiscount, expiry } = req.body;
    const coupon = await couponModel.create({
      code,
      discountType,
      discountValue: Number(discountValue),
      minOrderAmount: Number(minOrderAmount || 0),
      maxDiscount: maxDiscount ? Number(maxDiscount) : null,
      expiry: Number(expiry),
    });
    res.json({ success: true, coupon });
  } catch (e) {
    console.log(e);
    res.json({ success: false, message: e.message });
  }
};

export const listCoupons = async (req, res) => {
  try {
    const coupons = await couponModel.find({}).sort({ date: -1 });
    res.json({ success: true, coupons });
  } catch (e) {
    console.log(e);
    res.json({ success: false, message: e.message });
  }
};
