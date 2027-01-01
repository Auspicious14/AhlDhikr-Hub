import { Router } from "express";
import { getPrismaClient } from "../services/prisma.service";

const HOUR_MS = 60 * 60 * 1000;
// The form is public, so cap what one address and everyone together can store.
const MAX_PER_EMAIL_PER_HOUR = 5;
const MAX_PER_DAY = 200;

const router = Router();

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim() : "";

router.post("/", async (req, res) => {
  const name = text(req.body?.name);
  const email = text(req.body?.email).toLowerCase();
  const message = text(req.body?.message);

  // Hidden field that only bots fill in. Answer as if the message was sent.
  if (text(req.body?.website)) {
    return res.status(201).json({ message: "Message sent" });
  }

  const problem =
    !name || name.length > 100
      ? "Please enter your name, up to 100 characters."
      : email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
        ? "Please enter a valid email address."
        : message.length < 10 || message.length > 5000
          ? "Your message must be between 10 and 5,000 characters."
          : null;
  if (problem) {
    return res.status(400).json({ message: problem });
  }

  try {
    const { contactMessage } = getPrismaClient();
    const now = Date.now();
    const [fromEmail, today] = await Promise.all([
      contactMessage.count({
        where: { email, createdAt: { gte: new Date(now - HOUR_MS) } },
      }),
      contactMessage.count({
        where: { createdAt: { gte: new Date(now - 24 * HOUR_MS) } },
      }),
    ]);
    if (fromEmail >= MAX_PER_EMAIL_PER_HOUR || today >= MAX_PER_DAY) {
      return res
        .status(429)
        .json({ message: "Too many messages. Please try again later." });
    }

    await contactMessage.create({ data: { name, email, message } });
    return res.status(201).json({ message: "Message sent" });
  } catch (error) {
    console.error("Error saving contact message:", error);
    return res.status(500).json({
      message: "Your message could not be sent. Please try again later.",
    });
  }
});

export default router;
