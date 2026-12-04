# servicio-ia

Motor de respuestas del bot de Alquileres 4 Esquinas (Fastify + TypeScript).

El servicio es **LLM-first**: recibe el mensaje, el historial de la conversación,
el catálogo real y el calendario de reservas/bloqueos de cada departamento.
Calcula la disponibilidad de las fechas detectadas y arma un prompt con esos
datos; el modelo redacta la respuesta. No hay respuestas prefabricadas por
intención ni un embudo obligatorio de reserva.

## Qué resuelve

- Disponibilidad real por fechas, incluyendo reservas pendientes/confirmadas y
  bloqueos manuales.
- Precios por noche y total estimado de la estadía.
- Características, capacidad, ubicación y ficha de cada departamento.
- Preguntas sobre La Serena y consultas generales.
- Derivación a una persona cuando el cliente la pide o cuando hace falta.
- Memoria de la conversación: recibe hasta 60 turnos y usa los últimos 30 en el
  modelo.

Si el proveedor de IA falla, responde con un resumen de disponibilidad calculado
localmente. No inventa datos.

## Variables de entorno

`PORT`, `LOG_LEVEL`, `NVIDIA_API_KEY`, `NIM_BASE_URL`, `NIM_MODEL`,
`NIM_TIMEOUT_MS`, `CATALOG_URL`, `RATE_LIMIT_PER_PHONE`, `INTERNAL_API_TOKEN`.
Ver `.env.example`.

Sin `NVIDIA_API_KEY` el servicio sigue funcionando con el motor local de
respaldo, sin llamar al proveedor externo.

## Comandos

```bash
npm install
npm run dev        # desarrollo con tsx watch
npm run build      # compila a dist/
npm start          # ejecuta dist/
npm run typecheck  # tsc --noEmit
npm test           # pruebas (Vitest)
npm run coverage   # pruebas + coverage/coverage-summary.json
npm run simulate   # simulador de personas contra /chat
```

## Calidad

CI en `.github/workflows/ci.yml`: install → typecheck → test + coverage → build
→ auditoría de dependencias.
