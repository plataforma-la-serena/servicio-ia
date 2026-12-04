import type { Intent } from "../types";

const RESERVATION_PATTERNS = [
  /\breserv/,
  /\bquiero (arrendar|alquilar|tomar)\b/,
  /\bquiero (el|ese|este) (departamento|depto|dpto)\b/,
  /\b(hacer|concretar) la reserva\b/,
  /\b(interes(ado|ada|a)|me interesa)\b/,
  /\b(pagar|se[nñ]ar|abonar) (la|una|mi) (reserva|se[nñ]a|estad[ií]a)\b/,
  /\btransferir (la|una) (se[nñ]a|reserva)\b/,
  /\bdni\b/,
  /\bdocumento\b/,
];

const GREETING_PATTERNS = [
  /^hola\b/,
  /^holis\b/,
  /^holi\b/,
  /^buenas\b/,
  /^buen(os|as) (dias|tardes|noches)\b/,
  /^buen dia\b/,
  /^que tal\b/,
  /^hey\b/,
];

const OFF_TOPIC_PATTERNS = [
  /\bfutbol\b/,
  /\bpolitica\b/,
  /\belecciones\b/,
  /\bchiste\b/,
  /\breceta\b/,
  /\bprograma(r|cion)\b/,
];

const HUMAN_REQUEST_PATTERNS = [
  /(hablar|comunicar(me)?|pas(ar|ame)|deriv\w*|transferir(me)?)\s+(con|a)\s+(alguien|una persona|un humano|un asesor|un agente|una asesora|una agente|una persona real|el equipo)/,
  /(quiero|necesito|prefiero)\s+(una persona|un humano|un asesor|un agente|hablar con alguien|atencion humana)/,
  /(me )?atienda\s+(una|un)\s+(persona|humano|asesor|agente)/,
  /(atencion|soporte|ayuda) humana/,
  /\bpersona real\b/,
  /\bhablar con (el|la) (duen[oa]|equipo|encargad[oa])\b/,
];

export function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

export function detectIntent(message: string): Intent {
  const text = normalize(message);

  if (RESERVATION_PATTERNS.some((pattern) => pattern.test(text))) {
    return "reservation";
  }
  if (GREETING_PATTERNS.some((pattern) => pattern.test(text))) {
    return "greeting";
  }
  if (OFF_TOPIC_PATTERNS.some((pattern) => pattern.test(text))) {
    return "off_topic";
  }
  return "question";
}

export function isHumanRequest(message: string): boolean {
  const text = normalize(message);
  return HUMAN_REQUEST_PATTERNS.some((pattern) => pattern.test(text));
}

export function isAffirmative(message: string): boolean {
  return /^(si|dale|ok|okay|de una|por favor|confirmo|claro|listo|obvio|perfecto|hacelo|hacelo ya)\b/.test(
    normalize(message).trim(),
  );
}
