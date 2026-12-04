import { describe, expect, it } from "vitest";
import type { ApartmentContext } from "../types";
import { parseDateRange } from "./availability.service";
import { buildSystemPrompt, type PromptContext } from "./prompt.service";

const apartments: ApartmentContext[] = [
  {
    id: "a1",
    title: "Dpto. Gladys Piso 3",
    description: "Departamento con dos dormitorios y balcón.",
    pricePerNight: 55000,
    capacity: 4,
    features: ["Wi-Fi", "Estacionamiento"],
    images: ["/media/1", "/media/2"],
    latitude: -29.930406,
    longitude: -71.277637,
    blockedRanges: [
      {
        startDate: "2026-12-31",
        endDate: "2027-01-02",
        type: "booking",
        status: "CONFIRMED",
      },
    ],
  },
  {
    id: "a2",
    title: "Dpto. Edita Piso 1",
    description: "Departamento con tres dormitorios.",
    pricePerNight: 66000,
    capacity: 5,
    features: ["Wi-Fi"],
    blockedRanges: [],
  },
];

function context(overrides: Partial<PromptContext> = {}): PromptContext {
  return {
    apartments,
    catalogUrl: "https://sitio.test",
    today: "2026-12-04",
    dateRange: parseDateRange("del 30/12/26 al 3/1/27", "2026-12-04"),
    ...overrides,
  };
}

describe("buildSystemPrompt", () => {
  it("incluye el catálogo real con precio, capacidad, ficha y mapa", () => {
    const prompt = buildSystemPrompt(context());

    expect(prompt).toContain("Alquileres 4 Esquinas");
    expect(prompt).toContain("Dpto. Gladys Piso 3");
    expect(prompt).toContain("55.000");
    expect(prompt).toContain("hasta 4 personas");
    expect(prompt).toContain("https://sitio.test/departamentos/a1");
    expect(prompt).toContain("google.com/maps");
  });

  it("incluye las fechas ocupadas de cada departamento", () => {
    const prompt = buildSystemPrompt(context());

    expect(prompt).toContain("31 de diciembre de 2026");
    expect(prompt).toContain("2 de enero de 2027");
  });

  it("calcula disponibilidad real para el rango consultado", () => {
    const prompt = buildSystemPrompt(context());

    expect(prompt).toContain("DISPONIBLE");
    expect(prompt).toContain("OCUPADO en esas fechas");
    expect(prompt).toContain("264.000");
    expect(prompt).toContain("4 noches");
  });

  it("avisa cuando el rango es inválido y no afirma disponibilidad", () => {
    const prompt = buildSystemPrompt(
      context({
        dateRange: parseDateRange("del 30/12/26 al 3/12/26", "2026-12-04"),
      }),
    );

    expect(prompt).toContain("rango inválido");
    expect(prompt).toContain("No afirmes que hay disponibilidad");
  });

  it("pide fechas cuando no se detectaron", () => {
    const prompt = buildSystemPrompt(
      context({
        dateRange: parseDateRange("hola", "2026-12-04"),
      }),
    );

    expect(prompt).toContain("No se detectaron fechas completas");
    expect(prompt).toContain("pedile fecha de entrada y salida");
  });

  it("incluye los datos ya aportados de la conversación", () => {
    const prompt = buildSystemPrompt(
      context({ customerName: "Ana Díaz", guests: 4, apartment: "Dpto. Edita Piso 1" }),
    );

    expect(prompt).toContain("Nombre del cliente: Ana Díaz");
    expect(prompt).toContain("Personas mencionadas: 4");
    expect(prompt).toContain("Departamento mencionado: Dpto. Edita Piso 1");
  });

  it("separa los departamentos que alcanzan para el grupo", () => {
    const prompt = buildSystemPrompt(context({ guests: 5 }));

    expect(prompt).toContain("Capacidad requerida: 5 personas");
    expect(prompt).toContain("Alcanzan: Dpto. Edita Piso 1");
    expect(prompt).toContain(
      "No alcanzan y no deben ofrecerse para este grupo: Dpto. Gladys Piso 3",
    );
  });

  it("no obliga a compartir el catálogo en cada respuesta", () => {
    const prompt = buildSystemPrompt(context());

    expect(prompt).toContain("No agregues el enlace del catálogo automáticamente");
  });

  it("avisa cuando no hay departamentos publicados", () => {
    const prompt = buildSystemPrompt(context({ apartments: [] }));

    expect(prompt).toContain("No hay departamentos publicados");
  });
});
