"use client";

/**
 * FORGE — Live credit meter (Phase 11).
 *
 * Subscribes to the user's balance + the latest ledger events, so it
 * ticks down IN REAL TIME while agents run, plans generate, or
 * deploys ship. Compact chip form for headers.
 */
import { useEffect, useRef, useState } from "react";
import { useForgeAuth } from "@/lib/auth-context";
import {
  subscribeCreditEvents,
  subscribeCredits,
  type CreditEventView,
} from "@/lib/phase11-client";

export function CreditMeter() {
  const { user } = useForgeAuth();
  const [balance, setBalance] = useState<number | null>(null);
  const [events, setEvents] = useState<CreditEventView[]>([]);
  const [flash, setFlash] = useState<"up" | "down" | null>(null);
  const prev = useRef<number | null>(null);

  useEffect(() => {
    if (!user) return;
    const unsubBalance = subscribeCredits(user.uid, (b) => {
      setBalance(b);
      if (prev.current !== null && b !== prev.current) {
        setFlash(b < prev.current ? "down" : "up");
        setTimeout(() => setFlash(null), 700);
      }
      prev.current = b;
    });
    const unsubEvents = subscribeCreditEvents(user.uid, setEvents);
    return () => {
      unsubBalance();
      unsubEvents();
    };
  }, [user]);

  if (!user) return null;
  const latest = events[0];

  return (
    <div
      className="glass flex items-center gap-2.5 px-3.5 py-2"
      title={latest ? `${latest.reason} (${latest.delta})` : undefined}
    >
      <span className="relative flex h-2 w-2">
        <span
          className={`absolute inline-flex h-full w-full rounded-full ${
            flash === "down"
              ? "bg-rose-400"
              : flash === "up"
                ? "bg-emerald-400"
                : "bg-violet-400"
          } animate-ping opacity-75`}
        />
        <span
          className={`relative inline-flex h-2 w-2 rounded-full ${
            flash === "down"
              ? "bg-rose-400"
              : flash === "up"
                ? "bg-emerald-400"
                : "bg-violet-400"
          }`}
        />
      </span>
      <span className="label-caps !tracking-[0.16em]">Credits</span>
      <span
        className={`mono text-sm font-bold tabular-nums transition-colors duration-500 ${
          flash === "down"
            ? "text-rose-300"
            : flash === "up"
              ? "text-emerald-300"
              : "gradient-text"
        }`}
      >
        {balance === null ? "…" : balance.toLocaleString()}
      </span>
      {latest ? (
        <span className="mono max-w-[150px] truncate text-[10px] text-slate-500">
          {latest.delta} · {latest.reason}
        </span>
      ) : null}
    </div>
  );
}
