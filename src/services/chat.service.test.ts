import { describe, expect, it, vi } from "vitest";
import type { AppConfig } from "../config";
import type { ApartmentContext, ChatRequest } from "../types";
import { ChatService } from "./chat.service";
import type { LlmClient } from "./llm.service";

const config: AppConfig = {
  port: 3002,
  logLevel: "silent",
  nvidiaApiKey: "",
  nimBaseUrl: "https://integrate.api.nvidia.com/v1",
  nimModel: "mock",
  nimTimeoutMs: 1000,
  catalogUrl: "https://alquileres4esquinas.com",
  rateLimitPerPhone: 10,
};

const apartments: ApartmentContext[] = [
  {
    id: "a1",
    title: "Dpto. Gladys Piso 3",
    description: "Departamento con dos dormitorios y balcón.",
    pricePerNight: 55000,
    capacity: 4,
    features: ["Wi-Fi", "Estacionamiento"],
    images: ["/media/1"],
    blockedRanges: [],
  },
  {
    id: "a2",
    title: "Dpto. Edita Piso 1",
    description: "Departamento con tres dormitorios.",
    pricePerNight: 66000,
    capacity: 5,
    features: ["Wi-Fi"],
    blockedRanges: [
      {
        startDate: "2026-12-31",
        endDate: "2027-01-02",
        type: "booking",
        status: "CONFIRMED",
      },
    ],
  },
];

function request(overrides: Partial<ChatRequest> = {}): ChatRequest {
  return {
    message: "del 30/12/26 al 3/1/27",
    phone: "+5492615555555",
    history: [],
    apartments,
    source: "text",
    today: "2026-12-04",
    ...overrides,
  };
}

function fakeLlm(content: string): LlmClient & {
  complete: ReturnType<typeof vi.fn>;
} {
  return {
    model: "test",
    complete: vi.fn().mockResolvedValue(content),
  };
}

describe("ChatService.reply", () => {
  it("usa el LLM como motor principal y no reescribe su respuesta", async () => {
    const llm = fakeLlm("Sí, Gladys está libre esas fechas. Son 4 noches.");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(request());

    expect(llm.complete).toHaveBeenCalled();
    expect(result.reply).toBe(
      "Sí, Gladys está libre esas fechas. Son 4 noches.",
    );
    expect(result.reply).not.toContain(config.catalogUrl);
  });

  it("manda al prompt la disponibilidad calculada y el historial", async () => {
    const llm = fakeLlm("Respuesta");
    const chat = new ChatService(llm, config);
    const history = [
      { role: "user" as const, content: "Hola, busco para 4 personas." },
      { role: "assistant" as const, content: "¿Para qué fechas?" },
    ];

    await chat.reply(
      request({
        message: "del 30/12/26 al 3/1/27",
        history,
      }),
    );

    const [system, , passedHistory] = llm.complete.mock.calls[0];
    expect(system).toContain("DISPONIBLE");
    expect(system).toContain("OCUPADO");
    expect(system).toContain("4 noches");
    expect(passedHistory).toEqual(history);
  });

  it("quita la etiqueta de derivación y marca wantsHuman", async () => {
    const llm = fakeLlm(
      "Claro, una persona del equipo va a continuar la conversación.\n[[HANDOFF]]",
    );
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({ message: "quiero hablar con una persona" }),
    );

    expect(result.reply).not.toContain("[[HANDOFF]]");
    expect(result.wantsHuman).toBe(true);
    expect(result.handoff).toBe(true);
  });

  it("detecta el pedido de humano aunque el modelo no ponga la etiqueta", async () => {
    const llm = fakeLlm("Te paso con el equipo.");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({ message: "quiero hablar con una persona real" }),
    );

    expect(result.wantsHuman).toBe(true);
    expect(result.handoff).toBe(true);
  });

  it("recuerda el nombre ya guardado en la sesión", async () => {
    const llm = fakeLlm("Listo, Ana.");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({
        message: "¿y para 4 personas?",
        session: { customerName: "Ana Díaz" },
      }),
    );

    expect(result.customerName).toBe("Ana Díaz");
    const [system] = llm.complete.mock.calls[0];
    expect(system).toContain("Nombre del cliente: Ana Díaz");
  });

  it("extrae un nombre explícito sin cambiar la respuesta", async () => {
    const llm = fakeLlm("Perfecto, te ayudo con la reserva.");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({ message: "me llamo Juan Pérez" }),
    );

    expect(result.customerName).toBe("Juan Pérez");
    expect(result.reply).toBe("Perfecto, te ayudo con la reserva.");
  });

  it("convierte el énfasis de Markdown al formato de WhatsApp", async () => {
    const llm = fakeLlm("El total es **$220.000 CLP**.");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(request());

    expect(result.reply).toBe("El total es *$220.000 CLP*.");
  });

  it("marca la intención de reserva para avisar al equipo", async () => {
    const llm = fakeLlm("Dale, contame las fechas.");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({ message: "quiero reservar para enero" }),
    );

    expect(result.wantsReservation).toBe(true);
  });

  it("no convierte una pregunta ajena al negocio en un rechazo prefabricado", async () => {
    const llm = fakeLlm(
      "No soy bueno para los chistes, pero puedo ayudarte con el alquiler.",
    );
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({ message: "contame un chiste" }),
    );

    expect(result.reply).toBe(
      "No soy bueno para los chistes, pero puedo ayudarte con el alquiler.",
    );
    expect(result.intent).toBe("off_topic");
  });

  it("incluye los departamentos mencionados para poder enviar fotos", async () => {
    const llm = fakeLlm("Te muestro el Gladys Piso 3.");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({ message: "mostrame fotos de Gladys" }),
    );

    expect(result.apartmentIds).toContain("a1");
  });

  it("reconoce el departamento por su nombre corto en el historial", async () => {
    const llm = fakeLlm("Sí, tiene cocina.");
    const chat = new ChatService(llm, config);

    await chat.reply(
      request({
        message: "¿y tiene cocina?",
        history: [
          { role: "user", content: "me interesa el de Gladys" },
          {
            role: "assistant",
            content: "Gladys está a una cuadra de Av. del Mar.",
          },
        ],
      }),
    );

    const [system] = llm.complete.mock.calls[0];
    expect(system).toContain("Departamento mencionado: Dpto. Gladys Piso 3");
  });

  it("responde con datos reales si el proveedor falla", async () => {
    const llm: LlmClient = {
      model: "test",
      complete: vi.fn().mockRejectedValue(new Error("sin red")),
    };
    const chat = new ChatService(llm, config);
    const result = await chat.reply(request());

    expect(result.reply).toContain("Gladys");
    expect(result.reply).toContain("220.000");
  });

  it("funciona sin proveedor configurado usando el catálogo", async () => {
    const chat = new ChatService(null, config);
    const result = await chat.reply(
      request({ message: "del 30/12/26 al 3/1/27" }),
    );

    expect(result.reply).toContain("Gladys");
    expect(result.reply).not.toContain("Edita");
  });

  it("pide fechas si no hay ninguna y no inventa disponibilidad", async () => {
    const llm = fakeLlm("¿Para qué fechas lo buscás?");
    const chat = new ChatService(llm, config);
    const result = await chat.reply(
      request({ message: "¿tienen algo disponible?" }),
    );

    const [system] = llm.complete.mock.calls[0];
    expect(system).toContain("No se detectaron fechas completas");
    expect(result.reply).toBe("¿Para qué fechas lo buscás?");
  });
});
