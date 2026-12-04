import type { FastifyPluginAsync } from "fastify";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { PhoneRateLimiter } from "../lib/rate-limiter";
import type { ChatService } from "../services/chat.service";

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const blockedRangeSchema = z.object({
  startDate: isoDate,
  endDate: isoDate,
  type: z.enum(["booking", "block"]),
  status: z.string().max(20).optional(),
  reason: z.string().max(200).nullable().optional(),
});

const apartmentSchema = z.object({
  id: z.string().min(1).max(80),
  title: z.string().min(1).max(160),
  description: z.string().max(2000),
  pricePerNight: z.number().int().nonnegative(),
  capacity: z.number().int().positive(),
  features: z.array(z.string().max(120)).max(40),
  images: z.array(z.string().max(500)).max(20).optional(),
  coverIndex: z.number().int().nonnegative().optional(),
  latitude: z.number().min(-90).max(90).nullable().optional(),
  longitude: z.number().min(-180).max(180).nullable().optional(),
  blockedRanges: z.array(blockedRangeSchema).max(200).default([]),
});

const chatSchema = z.object({
  message: z.string().min(1).max(2000),
  phone: z.string().regex(/^\+?[0-9]{8,15}$/),
  history: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().max(4000),
      }),
    )
    .max(60)
    .default([]),
  apartments: z.array(apartmentSchema).max(50).default([]),
  source: z.enum(["text", "audio"]).optional().default("text"),
  today: isoDate.optional(),
  session: z
    .object({
      customerName: z.string().max(120).nullable().optional(),
      wantsReservation: z.boolean().optional(),
      wantsHuman: z.boolean().optional(),
    })
    .optional(),
});

export interface ChatRouteDeps {
  chat: ChatService;
  limiter: PhoneRateLimiter;
  internalToken?: string;
}

function authorized(provided: string | string[] | undefined, expected: string): boolean {
  if (!expected) {
    return true;
  }
  if (typeof provided !== "string") {
    return false;
  }
  const left = Buffer.from(provided);
  const right = Buffer.from(expected);
  return left.length === right.length && timingSafeEqual(left, right);
}

export const chatRoutes: FastifyPluginAsync<ChatRouteDeps> = async (
  app,
  deps,
) => {
  app.post("/chat", async (request, reply) => {
    if (!authorized(request.headers["x-service-token"], deps.internalToken ?? "")) {
      return reply.code(401).send({ error: "No autorizado" });
    }

    const parsed = chatSchema.safeParse(request.body);

    if (!parsed.success) {
      return reply.code(400).send({
        error: "Solicitud inválida",
        fields: parsed.error.issues.map((issue) => issue.path.join(".")),
      });
    }

    if (!deps.limiter.allow(parsed.data.phone)) {
      return reply
        .code(429)
        .send({ error: "Demasiadas consultas. Esperá un minuto." });
    }

    return deps.chat.reply(parsed.data);
  });
};
