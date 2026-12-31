/** Subset of the server PartnerWorkspaceResponse used by the gate presentation. */
export type GateRole = "OWNER" | "MANAGER" | "GUARD";
export interface GateWorkspace {
  lotId: string;
  operatingMode: "MANUAL" | "SEMI_AUTOMATED" | "AUTOMATED";
  configVersion: number;
  actorRoles: string[];
  enabledCapabilities: string[];
  allowedActions: string[];
}

export function parseGateWorkspace(value: unknown, lotId: string, role: string): GateWorkspace | null {
  if (!value || typeof value !== "object") return null;
  const w = value as Record<string, unknown>;
  const strings = (v: unknown): v is string[] => Array.isArray(v) && v.every(x => typeof x === "string");
  if (w.lotId !== lotId || !["MANUAL", "SEMI_AUTOMATED", "AUTOMATED"].includes(String(w.operatingMode)) ||
      !Number.isSafeInteger(w.configVersion) || Number(w.configVersion) < 1 ||
      !strings(w.actorRoles) || !w.actorRoles.includes(role) ||
      !strings(w.enabledCapabilities) || !strings(w.allowedActions)) return null;
  return w as unknown as GateWorkspace;
}

/** Configuration is not proof of equipment health or an evidence requirement.
 * Existing exit obligations must remain available even when capabilities change. */
export function gatePresentation(workspace: GateWorkspace | null) {
  const cap = (name: string) => workspace?.enabledCapabilities.includes(name) === true;
  const action = (name: string) => workspace?.allowedActions.includes(name) === true;
  const photo = cap("PHOTO_CAPTURE");
  return {
    confirmed: workspace !== null,
    manualEntry: cap("MANUAL_ENTRY") && action("GATE_MANUAL_ENTRY"),
    qr: cap("QR_SCAN") && action("GATE_QR_SCAN"),
    photo,
    ocr: photo && cap("ALPR"),
    barrierSimulation: cap("AUTO_BARRIER"),
    mode: workspace?.operatingMode ?? null,
  };
}
