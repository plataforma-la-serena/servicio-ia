import type { ApartmentContext, BlockedRange } from "../types";

const MONTHS: Record<string, number> = {
  ene: 1,
  feb: 2,
  mar: 3,
  abr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  ago: 8,
  sep: 9,
  set: 9,
  oct: 10,
  nov: 11,
  dic: 12,
};

export type ParsedDateRange =
  | {
      kind: "range";
      checkIn: string;
      checkOut: string;
      nights: number;
      singleDate: boolean;
      past: boolean;
    }
  | {
      kind: "invalid";
      checkIn: string;
      checkOut: string;
      reason: string;
    }
  | { kind: "none" };

export interface AvailabilityRow {
  apartment: ApartmentContext;
  available: boolean;
  conflicts: BlockedRange[];
  nights: number;
  total: number;
}

interface DateToken {
  index: number;
  day: number;
  month: number;
  year?: string;
}

function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function isoDate(year: number, month: number, day: number): string | null {
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return `${year}-${pad(month)}-${pad(day)}`;
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function daysBetween(start: string, end: string): number {
  const from = Date.parse(`${start}T00:00:00Z`);
  const to = Date.parse(`${end}T00:00:00Z`);
  return Math.round((to - from) / 86_400_000);
}

/** Fecha de hoy en Chile, sin depender de la zona horaria del servidor. */
export function todayInChile(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Santiago",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const value = (type: string) =>
    parts.find((part) => part.type === type)?.value ?? "";

  return `${value("year")}-${value("month")}-${value("day")}`;
}

function resolveDate(
  token: DateToken,
  today: string,
  notBefore?: string,
): string | null {
  if (token.year) {
    const year =
      token.year.length <= 2
        ? 2000 + Number(token.year)
        : Number(token.year);
    if (year < 2000 || year > 2100) {
      return null;
    }
    return isoDate(year, token.month, token.day);
  }

  let year = Number(today.slice(0, 4));
  let iso = isoDate(year, token.month, token.day);
  if (!iso) {
    return null;
  }

  if (notBefore) {
    while (iso <= notBefore) {
      year += 1;
      iso = isoDate(year, token.month, token.day);
      if (!iso || year > Number(today.slice(0, 4)) + 3) {
        return null;
      }
    }
    return iso;
  }

  while (iso < today) {
    year += 1;
    iso = isoDate(year, token.month, token.day);
    if (!iso || year > Number(today.slice(0, 4)) + 3) {
      return null;
    }
  }

  return iso;
}

function validMonth(name: string): number | null {
  return MONTHS[name.slice(0, 3)] ?? null;
}

interface MonthRangeMatch {
  firstDay: number;
  secondDay: number;
  month: number;
  year?: string;
}

function matchMonthRange(text: string): MonthRangeMatch | null {
  const match = text.match(
    /(?:del|desde el|entre el)?\s*(\d{1,2})\s*(?:al|a|hasta el?|y el?)\s*(\d{1,2})\s+de\s+([a-z]{3,})\.?(?:\s+(?:de|del)?\s*(\d{2,4}))?/,
  );
  if (!match) {
    return null;
  }

  const month = validMonth(match[3]);
  if (!month) {
    return null;
  }

  return {
    firstDay: Number(match[1]),
    secondDay: Number(match[2]),
    month,
    year: match[4],
  };
}

function collectDateTokens(text: string): DateToken[] {
  const tokens: DateToken[] = [];

  const numeric =
    /\b(\d{1,2})([\/-])(\d{1,2})(?:\2(\d{2,4}))?\b|\b(\d{1,2})\.(\d{1,2})\.(\d{2,4})\b/g;
  for (const match of text.matchAll(numeric)) {
    if (match.index === undefined) {
      continue;
    }
    const day = Number(match[1] ?? match[5]);
    const month = Number(match[3] ?? match[6]);
    const year = match[4] ?? match[7];
    if (day < 1 || day > 31 || month < 1 || month > 12) {
      continue;
    }
    tokens.push({ index: match.index, day, month, year });
  }

  const textual =
    /\b(\d{1,2})\s*(?:de\s+|del\s+)?([a-z]{3,})\.?(?:\s+(?:de\s+|del\s+)?(\d{2,4}))?/g;
  for (const match of text.matchAll(textual)) {
    if (match.index === undefined) {
      continue;
    }
    const month = validMonth(match[2]);
    if (!month) {
      continue;
    }
    const day = Number(match[1]);
    if (day < 1 || day > 31) {
      continue;
    }
    tokens.push({
      index: match.index,
      day,
      month,
      year: match[3],
    });
  }

  return tokens
    .sort((left, right) => left.index - right.index)
    .filter(
      (token, index, all) =>
        index === 0 ||
        token.index !== all[index - 1].index ||
        token.day !== all[index - 1].day ||
        token.month !== all[index - 1].month,
    );
}

/**
 * Detecta un rango de fechas en el mensaje actual. No inventa fechas: si solo
 * hay una, devuelve una estadía de una noche marcada como `singleDate` para
 * que el modelo pida la fecha de salida antes de confirmar.
 */
export function parseDateRange(
  message: string,
  today: string,
): ParsedDateRange {
  const text = normalize(message);
  const monthRange = matchMonthRange(text);

  let checkIn: string | null = null;
  let checkOut: string | null = null;
  let singleDate = false;

  if (monthRange) {
    const first = resolveDate(
      {
        index: 0,
        day: monthRange.firstDay,
        month: monthRange.month,
        year: monthRange.year,
      },
      today,
    );
    const second = first
      ? resolveDate(
          {
            index: 1,
            day: monthRange.secondDay,
            month: monthRange.month,
            year: monthRange.year,
          },
          today,
          first,
        )
      : null;
    checkIn = first;
    checkOut = second;
  } else {
    const tokens = collectDateTokens(text);
    if (tokens.length === 0) {
      return { kind: "none" };
    }

    checkIn = resolveDate(tokens[0], today);
    if (!checkIn) {
      return { kind: "none" };
    }

    if (tokens.length === 1) {
      singleDate = true;
      checkOut = addDays(checkIn, 1);
    } else {
      checkOut = resolveDate(tokens[1], today, checkIn);
    }
  }

  if (!checkIn || !checkOut) {
    return { kind: "none" };
  }

  if (checkOut <= checkIn) {
    return {
      kind: "invalid",
      checkIn,
      checkOut,
      reason:
        "La fecha de salida es anterior o igual a la de entrada. Pedí que confirme las fechas; no afirmes disponibilidad.",
    };
  }

  return {
    kind: "range",
    checkIn,
    checkOut,
    nights: daysBetween(checkIn, checkOut),
    singleDate,
    past: checkIn < today,
  };
}

export function computeAvailability(
  apartments: ApartmentContext[],
  range: Extract<ParsedDateRange, { kind: "range" }>,
): AvailabilityRow[] {
  return apartments.map((apartment) => {
    const conflicts = (apartment.blockedRanges ?? []).filter(
      (block) =>
        block.startDate < range.checkOut && block.endDate > range.checkIn,
    );

    return {
      apartment,
      available: conflicts.length === 0,
      conflicts,
      nights: range.nights,
      total: apartment.pricePerNight * range.nights,
    };
  });
}

export function formatDateEs(iso: string): string {
  return new Intl.DateTimeFormat("es-CL", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${iso}T12:00:00Z`));
}
