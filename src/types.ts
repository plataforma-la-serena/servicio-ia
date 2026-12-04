export type Intent = "greeting" | "question" | "reservation" | "off_topic";

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface BlockedRange {
  startDate: string;
  endDate: string;
  type: "booking" | "block";
  status?: string;
  reason?: string | null;
}

export interface ApartmentContext {
  id: string;
  title: string;
  description: string;
  pricePerNight: number;
  capacity: number;
  features: string[];
  images?: string[];
  coverIndex?: number;
  latitude?: number | null;
  longitude?: number | null;
  blockedRanges?: BlockedRange[];
}

export interface SessionContext {
  customerName?: string | null;
  wantsReservation?: boolean;
  wantsHuman?: boolean;
}

export interface ChatRequest {
  message: string;
  phone: string;
  history: ChatTurn[];
  apartments: ApartmentContext[];
  source?: "text" | "audio";
  today?: string;
  session?: SessionContext;
}

export interface ChatResponse {
  reply: string;
  intent: Intent;
  handoff: boolean;
  model: string;
  apartmentIds: string[];
  customerName: string | null;
  wantsReservation: boolean;
  wantsHuman: boolean;
}
