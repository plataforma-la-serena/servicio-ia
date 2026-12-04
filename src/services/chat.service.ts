import type { AppConfig } from "../config";
import type {
  ApartmentContext,
  ChatRequest,
  ChatResponse,
  Intent,
} from "../types";
import {
  computeAvailability,
  formatDateEs,
  parseDateRange,
  todayInChile,
  type ParsedDateRange,
} from "./availability.service";
import { detectIntent, isHumanRequest, normalize } from "./guardrail.service";
import type { LlmClient } from "./llm.service";
import { buildSystemPrompt } from "./prompt.service";

const FALLBACK_REPLY =
  "Uy, no pude procesar bien tu mensaje. ¿Me lo volvés a escribir?";
const MAX_REPLY_CHARS = 3500;

const HANDOFF_TAGS = /\[\[(?:HANDOFF|EQUIPO|DERIVAR)\]\]/gi;
const HANDOFF_TAG = /\[\[(?:HANDOFF|EQUIPO|DERIVAR)\]\]/i;

const NAME_REQUEST = /(?:nombre|llam[aá]s|llam[ae]|c[oó]mo te llamas)/i;
const NAME_PATTERN =
  /(?:me llamo|mi nombre es|soy)\s+([A-Za-zÁÉÍÓÚÑÜáéíóúñü' -]{2,60})/i;

function recentUserText(input: ChatRequest, amount = 8): string {
  return [
    ...input.history
      .filter((turn) => turn.role === "user")
      .slice(-amount)
      .map((turn) => turn.content),
    input.message,
  ].join("\n");
}

function extractGuests(input: ChatRequest): number | null {
  const text = normalize(recentUserText(input));
  const matches = [
    ...text.matchAll(
      /\b(\d{1,2})\s*(?:personas?|adultos?|huespedes?|pax)\b/g,
    ),
    ...text.matchAll(/\bsomos\s+(\d{1,2})\b/g),
    ...text.matchAll(/\bpara\s+(\d{1,2})\s*(?:personas?|adultos?)\b/g),
  ];

  const last = matches.at(-1);
  if (!last) {
    return null;
  }
  const value = Number(last[1]);
  return Number.isInteger(value) && value >= 1 && value <= 20 ? value : null;
}

function apartmentAliases(title: string): string[] {
  const normalized = normalize(title);
  const aliases = new Set<string>([normalized]);
  const short = normalized
    .replace(/^(dpto\.?|depto\.?|departamento)\s+/, "")
    .replace(/\s+(piso|planta)\s+\w+$/, "")
    .trim();

  if (short.length >= 3) {
    aliases.add(short);
  }

  return [...aliases];
}

function containsAlias(text: string, alias: string): boolean {
  const escaped = alias.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
}

function matchApartment(
  text: string,
  apartment: ApartmentContext,
): number {
  return apartmentAliases(apartment.title).reduce((best, alias) => {
    if (!containsAlias(text, alias)) {
      return best;
    }
    return Math.max(best, text.lastIndexOf(alias));
  }, -1);
}

function extractApartment(input: ChatRequest): string | null {
  const text = normalize(recentUserText(input));
  let match: { title: string; index: number; titleLength: number } | null =
    null;

  for (const apartment of input.apartments) {
    const index = matchApartment(text, apartment);
    if (index < 0) {
      continue;
    }
    if (
      !match ||
      index > match.index ||
      (index === match.index && apartment.title.length > match.titleLength)
    ) {
      match = {
        title: apartment.title,
        index,
        titleLength: apartment.title.length,
      };
    }
  }

  return match?.title ?? null;
}

function titleCase(value: string): string {
  return value.replace(/\p{L}[\p{L}'’-]*/gu, (word) => {
    return word[0].toUpperCase() + word.slice(1).toLowerCase();
  });
}

function extractCustomerName(
  input: ChatRequest,
  fallback: string | null,
): string | null {
  const text = input.message.trim();
  const explicit = text.match(NAME_PATTERN);
  let candidate = explicit?.[1] ?? null;

  if (!candidate) {
    const lastAssistant = [...input.history]
      .reverse()
      .find((turn) => turn.role === "assistant");

    if (lastAssistant && NAME_REQUEST.test(lastAssistant.content)) {
      const words = text.split(/\s+/).filter(Boolean);
      if (
        words.length >= 2 &&
        words.length <= 4 &&
        /^[A-Za-zÁÉÍÓÚÑÜáéíóúñü' -]+$/.test(text)
      ) {
        candidate = text;
      }
    }
  }

  if (!candidate) {
    return fallback;
  }

  candidate = candidate
    .replace(/[.,;!?].*$/s, "")
    .replace(/^(soy|me llamo|mi nombre es|es)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (candidate.length < 2 || candidate.length > 60) {
    return fallback;
  }
  if (!/^[A-Za-zÁÉÍÓÚÑÜáéíóúñü' -]+$/.test(candidate)) {
    return fallback;
  }
  if (candidate.split(" ").length > 4) {
    return fallback;
  }

  const normalized = normalize(candidate);
  if (
    /(\bhola\b|\bgracias\b|\bbuenas\b|\bdale\b|\bok\b|\bsi\b|\bno\b|\bdepartamento\b|\bdepto\b|\bprecio\b|\breserv\w*\b|\bquiero\b|\bcuanto\b|\bdonde\b|\bque\b|\bchile\b|\bargentina\b|\bserena\b|\bpersonas?\b|\bnoches?\b)/.test(
      normalized,
    )
  ) {
    return fallback;
  }

  return titleCase(candidate);
}

function mentionedApartmentIds(
  input: ChatRequest,
  reply: string,
): string[] {
  const text = normalize(`${input.message}\n${reply}`);
  return input.apartments
    .filter((apartment) => matchApartment(text, apartment) >= 0)
    .map((apartment) => apartment.id);
}

function parseControlTags(raw: string): { reply: string; handoff: boolean } {
  return {
    reply: raw.replace(HANDOFF_TAGS, "").replace(/\n{3,}/g, "\n\n").trim(),
    handoff: HANDOFF_TAG.test(raw),
  };
}

function sanitizeReply(reply: string): string {
  const trimmed = reply
    .replace(/\r\n/g, "\n")
    .replace(/\*\*([^*\n]+)\*\*/g, "*$1*")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .replace(/^["“]+|["”]+$/g, "");

  if (trimmed.length <= MAX_REPLY_CHARS) {
    return trimmed;
  }

  const cut = trimmed.slice(0, MAX_REPLY_CHARS);
  const lastBreak = Math.max(cut.lastIndexOf("\n"), cut.lastIndexOf(". "));
  return (lastBreak > MAX_REPLY_CHARS * 0.6
    ? cut.slice(0, lastBreak + 1)
    : cut
  ).trim();
}

function localReply(
  input: ChatRequest,
  dateRange: ParsedDateRange,
  guests: number | null,
): string {
  if (input.apartments.length === 0) {
    return "No hay departamentos publicados en este momento.";
  }

  const candidates = guests
    ? input.apartments.filter((apartment) => apartment.capacity >= guests)
    : input.apartments;

  if (dateRange.kind === "range") {
    const rows = computeAvailability(candidates, dateRange);
    const available = rows.filter((row) => row.available).slice(0, 5);
    if (available.length === 0) {
      return `Para ${formatDateEs(dateRange.checkIn)} al ${formatDateEs(dateRange.checkOut)} no veo departamentos libres. ¿Querés probar otras fechas?`;
    }

    const list = available
      .map(
        (row) =>
          `- *${row.apartment.title}*: $${row.apartment.pricePerNight.toLocaleString("es-CL")} por noche; total ${row.nights} noches: $${row.total.toLocaleString("es-CL")}`,
      )
      .join("\n");

    return `Para ${formatDateEs(dateRange.checkIn)} al ${formatDateEs(dateRange.checkOut)} tengo estas opciones:\n${list}`;
  }

  return `Tengo ${input.apartments.length} departamentos publicados. Decime fechas, cuántas personas son y qué te interesa, y te paso las opciones que encajan.`;
}

function buildConversation(input: ChatRequest): {
  customerName: string | null;
  guests: number | null;
  apartment: string | null;
} {
  return {
    customerName: extractCustomerName(
      input,
      input.session?.customerName ?? null,
    ),
    guests: extractGuests(input),
    apartment: extractApartment(input),
  };
}

export class ChatService {
  constructor(
    private readonly llm: LlmClient | null,
    private readonly config: AppConfig,
  ) {}

  private baseResponse(
    partial: { reply: string; intent: Intent } & Partial<ChatResponse>,
  ): ChatResponse {
    return {
      handoff: false,
      apartmentIds: [],
      customerName: null,
      wantsReservation: false,
      wantsHuman: false,
      ...partial,
      model: this.llm?.model ?? "local",
    };
  }

  async reply(input: ChatRequest): Promise<ChatResponse> {
    const today = input.today ?? todayInChile();
    const dateRange = parseDateRange(input.message, today);
    const intent = detectIntent(input.message);
    const conversation = buildConversation(input);
    const explicitHuman = isHumanRequest(input.message);

    const system = buildSystemPrompt({
      apartments: input.apartments,
      catalogUrl: this.config.catalogUrl,
      today,
      dateRange,
      customerName: conversation.customerName,
      guests: conversation.guests,
      apartment: conversation.apartment,
      source: input.source,
    });

    let raw: string;
    if (!this.llm) {
      raw = localReply(input, dateRange, conversation.guests);
    } else {
      try {
        raw = await this.llm.complete(system, input.message, input.history);
      } catch {
        raw = localReply(input, dateRange, conversation.guests);
      }
    }

    const parsed = parseControlTags(raw);
    const reply = sanitizeReply(parsed.reply) || FALLBACK_REPLY;
    const wantsHuman = explicitHuman || parsed.handoff;
    const wantsReservation =
      intent === "reservation" ||
      Boolean(input.session?.wantsReservation);

    const apartmentIds = new Set(mentionedApartmentIds(input, reply));
    if (conversation.apartment) {
      const mentioned = input.apartments.find(
        (apartment) => apartment.title === conversation.apartment,
      );
      if (mentioned) {
        apartmentIds.add(mentioned.id);
      }
    }

    return this.baseResponse({
      reply,
      intent,
      handoff: wantsHuman,
      apartmentIds: [...apartmentIds],
      customerName: conversation.customerName,
      wantsReservation,
      wantsHuman,
    });
  }
}
