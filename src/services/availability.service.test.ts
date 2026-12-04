import { describe, expect, it } from "vitest";
import type { ApartmentContext } from "../types";
import {
  computeAvailability,
  formatDateEs,
  parseDateRange,
  todayInChile,
} from "./availability.service";

const TODAY = "2026-12-04";

function apartment(
  overrides: Partial<ApartmentContext> = {},
): ApartmentContext {
  return {
    id: "a1",
    title: "Dpto. Gladys Piso 3",
    description: "Departamento con dos dormitorios.",
    pricePerNight: 55000,
    capacity: 4,
    features: ["Wi-Fi"],
    blockedRanges: [],
    ...overrides,
  };
}

describe("todayInChile", () => {
  it("usa la zona horaria de Chile", () => {
    expect(todayInChile(new Date("2026-12-04T02:00:00Z"))).toBe("2026-12-03");
    expect(todayInChile(new Date("2026-12-04T15:00:00Z"))).toBe("2026-12-04");
  });
});

describe("parseDateRange", () => {
  it("lee un rango con año explícito", () => {
    expect(
      parseDateRange("del 30/12/26 al 3/1/27", TODAY),
    ).toEqual({
      kind: "range",
      checkIn: "2026-12-30",
      checkOut: "2027-01-03",
      nights: 4,
      singleDate: false,
      past: false,
    });
  });

  it("completa el año cuando el rango cruza diciembre y enero", () => {
    expect(parseDateRange("del 30/12 al 3/1", TODAY)).toEqual({
      kind: "range",
      checkIn: "2026-12-30",
      checkOut: "2027-01-03",
      nights: 4,
      singleDate: false,
      past: false,
    });
  });

  it("lee meses con nombre", () => {
    expect(
      parseDateRange("del 30 de diciembre al 3 de enero", TODAY),
    ).toEqual({
      kind: "range",
      checkIn: "2026-12-30",
      checkOut: "2027-01-03",
      nights: 4,
      singleDate: false,
      past: false,
    });
  });

  it("lee un rango de días dentro del mismo mes", () => {
    expect(parseDateRange("del 2 al 5 de enero", TODAY)).toEqual({
      kind: "range",
      checkIn: "2027-01-02",
      checkOut: "2027-01-05",
      nights: 3,
      singleDate: false,
      past: false,
    });
  });

  it("detecta un rango inválido en vez de inventar disponibilidad", () => {
    const result = parseDateRange("del 30/12/26 al 3/12/26", TODAY);

    expect(result.kind).toBe("invalid");
    if (result.kind === "invalid") {
      expect(result.checkIn).toBe("2026-12-30");
      expect(result.checkOut).toBe("2026-12-03");
    }
  });

  it("marca una sola fecha como estadía de una noche", () => {
    expect(parseDateRange("¿está libre el 30/12?", TODAY)).toEqual({
      kind: "range",
      checkIn: "2026-12-30",
      checkOut: "2026-12-31",
      nights: 1,
      singleDate: true,
      past: false,
    });
  });

  it("resuelve una fecha de enero como el próximo año", () => {
    expect(parseDateRange("para el 3/1", TODAY)).toEqual({
      kind: "range",
      checkIn: "2027-01-03",
      checkOut: "2027-01-04",
      nights: 1,
      singleDate: true,
      past: false,
    });
  });

  it("no confunde precios con fechas", () => {
    expect(parseDateRange("sale 55.000 por noche", TODAY)).toEqual({
      kind: "none",
    });
  });

  it("devuelve none cuando no hay fechas", () => {
    expect(parseDateRange("hola, ¿tienen disponibilidad?", TODAY)).toEqual({
      kind: "none",
    });
  });
});

describe("computeAvailability", () => {
  const range = parseDateRange("del 30/12 al 3/1", TODAY);
  if (range.kind !== "range") {
    throw new Error("El rango de prueba debería ser válido");
  }

  it("marca disponible cuando no hay bloqueos y calcula el total", () => {
    const [row] = computeAvailability([apartment()], range);

    expect(row.available).toBe(true);
    expect(row.total).toBe(220000);
    expect(row.conflicts).toEqual([]);
  });

  it("marca ocupado cuando una reserva se superpone", () => {
    const [row] = computeAvailability(
      [
        apartment({
          blockedRanges: [
            {
              startDate: "2026-12-31",
              endDate: "2027-01-02",
              type: "booking",
              status: "CONFIRMED",
            },
          ],
        }),
      ],
      range,
    );

    expect(row.available).toBe(false);
    expect(row.conflicts).toHaveLength(1);
  });

  it("no considera ocupado si la reserva termina el día de entrada", () => {
    const [row] = computeAvailability(
      [
        apartment({
          blockedRanges: [
            {
              startDate: "2026-12-28",
              endDate: "2026-12-30",
              type: "booking",
            },
          ],
        }),
      ],
      range,
    );

    expect(row.available).toBe(true);
  });

  it("no considera ocupado si la reserva empieza el día de salida", () => {
    const [row] = computeAvailability(
      [
        apartment({
          blockedRanges: [
            {
              startDate: "2027-01-03",
              endDate: "2027-01-05",
              type: "booking",
            },
          ],
        }),
      ],
      range,
    );

    expect(row.available).toBe(true);
  });
});

describe("formatDateEs", () => {
  it("formatea la fecha en español sin corrimientos", () => {
    expect(formatDateEs("2026-12-30")).toBe("30 de diciembre de 2026");
  });
});
