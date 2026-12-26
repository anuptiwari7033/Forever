import express from "express";
import { getWallet, creditWallet, debitWallet } from "../controllers/walletController.js";
import authUser from "../../../middleware/auth.js";
import adminAuth from "../../../middleware/adminAuth.js";

const walletRouter = express.Router();

walletRouter.post("/get", authUser, getWallet);
// Crediting is admin-only: a customer must not be able to add money to a wallet.
walletRouter.post("/credit", adminAuth, creditWallet);
walletRouter.post("/debit", authUser, debitWallet);

export default walletRouter;
