"use client";

import { useEffect, useRef, useState } from "react";

type InstallPromptEvent = Event & {
  prompt(): Promise<unknown>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

// The browser alone decides install eligibility. Never simulate installation
// or display guidance for unsupported browsers/standalone sessions.
export default function PwaInstallAction() {
  const [available, setAvailable] = useState(false);
  const deferred = useRef<InstallPromptEvent | null>(null);
  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)");
    const clear = () => { deferred.current = null; setAvailable(false); };
    const onPrompt = (event: Event) => {
      const prompt = event as InstallPromptEvent;
      if (standalone.matches || typeof prompt.prompt !== "function" || !prompt.userChoice) return;
      event.preventDefault();
      deferred.current = prompt;
      setAvailable(true);
    };
    const onDisplay = () => { if (standalone.matches) clear(); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", clear);
    standalone.addEventListener("change", onDisplay);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", clear);
      standalone.removeEventListener("change", onDisplay);
      deferred.current = null;
    };
  }, []);

  async function install() {
    const event = deferred.current;
    if (!event) return;
    deferred.current = null;
    setAvailable(false);
    try {
      await event.prompt();
      await event.userChoice;
    } catch {
      // No claim of success; the browser may cancel or reject the prompt.
    }
  }
  function dismiss() { deferred.current = null; setAvailable(false); }

  if (!available) return null;
  return (
    <aside aria-label="Cài ứng dụng SmartPark Go" className="flex flex-wrap items-center justify-center gap-2 border-b border-border-default bg-surface px-3 py-2 text-sm">
      <p className="text-text-secondary">Mở SmartPark Go từ màn hình chính.</p>
      <button type="button" onClick={() => void install()} className="min-h-[44px] rounded-md bg-primary-navy px-3 font-semibold text-white">Cài ứng dụng</button>
      <button type="button" onClick={dismiss} className="min-h-[44px] rounded-md px-3 text-text-secondary">Để sau</button>
    </aside>
  );
}
