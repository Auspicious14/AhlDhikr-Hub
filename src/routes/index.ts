import { Router } from "express";
import qaRouter from "./qa.routes";
import authRouter from "./auth.routes";
import contactRouter from "./contact.routes";

const router = Router();

router.use(qaRouter);
router.use("/auth", authRouter);
router.use("/contact", contactRouter);

export default router;
