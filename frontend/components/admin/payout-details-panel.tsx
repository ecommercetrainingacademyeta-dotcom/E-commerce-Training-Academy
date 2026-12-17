"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Eye, EyeOff, Loader2 } from "lucide-react";
import { backendFetch } from "@/lib/api";
import { REVEAL_VISIBLE_MS, payoutDetailRows, type PayoutDetailsView } from "@/lib/payout-details";

/**
 * One withdrawal's bank / UPI details for the admin paying it. Masked by default; "Show" asks the server for
 * the full details (audit-logged there) and they are masked again after a minute, when the tab is hidden or
 * when the page is left. Revealed details live only in this component's state — never stored or cached.
 */
export function PayoutDetailsPanel({ withdrawalId, autoLoad }: { withdrawalId: string; autoLoad: boolean }) {
  const [masked, setMasked] = useState<PayoutDetailsView | null>(null);
  const [revealed, setRevealed] = useState<{ details: PayoutDetailsView; until: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  async function request(method: "GET" | "POST") {
    const path = `/api/admin/withdrawals/${withdrawalId}/payout-details${method === "POST" ? "/reveal" : ""}`;
    const res = await backendFetch(path, { method, cache: "no-store" });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? "Couldn't load the payment details. Please try again.");
    return data.details as PayoutDetailsView;
  }

  async function loadMasked() {
    setBusy(true);
    setError(null);
    try {
      setMasked(await request("GET"));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function reveal() {
    setBusy(true);
    setError(null);
    try {
      const details = await request("POST");
      setRevealed({ details, until: Date.now() + REVEAL_VISIBLE_MS });
      setNow(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (!autoLoad) return;
    let live = true;
    request("GET")
      .then((d) => live && setMasked(d))
      .catch((err) => live && setError(err instanceof Error ? err.message : String(err)));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- load once per withdrawal
  }, [withdrawalId, autoLoad]);

  // Mask again after the time limit, or as soon as the tab is hidden.
  useEffect(() => {
    if (!revealed) return;
    const tick = setInterval(() => {
      if (Date.now() >= revealed.until) setRevealed(null);
      else setNow(Date.now());
    }, 1000);
    const onHide = () => document.visibilityState === "hidden" && setRevealed(null);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      clearInterval(tick);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [revealed]);

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied((c) => (c === label ? null : c)), 1500);
    } catch {
      setError("Couldn't copy — select the text instead.");
    }
  }

  if (!masked && !error) {
    return autoLoad || busy ? (
      <p className="mt-2 flex items-center gap-2 text-xs text-parchment-muted">
        <Loader2 className="h-3 w-3 animate-spin" /> Loading payment details…
      </p>
    ) : (
      <button type="button" onClick={loadMasked} className="mt-2 text-xs text-gold-400 underline-offset-2 hover:underline">
        View payment details
      </button>
    );
  }

  const shown = revealed?.details ?? masked;
  const secondsLeft = revealed ? Math.max(0, Math.ceil((revealed.until - now) / 1000)) : 0;

  return (
    <div className="mt-3 rounded-lg border border-border-strong p-3 text-xs" data-testid="payout-details">
      {shown && (
        <dl className="grid grid-cols-[auto_1fr_auto] items-center gap-x-3 gap-y-1">
          {payoutDetailRows(shown).map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-parchment-muted">{label}</dt>
              <dd className="font-mono text-parchment break-all">{value}</dd>
              <dd>
                {revealed && (
                  <button type="button" onClick={() => copy(label, value)} className="text-parchment-muted hover:text-gold-400" aria-label={`Copy ${label}`}>
                    {copied === label ? <Check className="h-3.5 w-3.5 text-emerald" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                )}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {revealed ? (
          <>
            <button type="button" onClick={() => setRevealed(null)} className="btn-outline !px-3 !py-1 text-xs">
              <EyeOff className="mr-1 inline h-3.5 w-3.5" /> Hide
            </button>
            <span className="text-parchment-muted">Hides in {secondsLeft}s · this view was logged</span>
          </>
        ) : (
          masked && (
            <button type="button" disabled={busy} onClick={reveal} className="btn-outline !px-3 !py-1 text-xs">
              {busy ? <Loader2 className="mr-1 inline h-3.5 w-3.5 animate-spin" /> : <Eye className="mr-1 inline h-3.5 w-3.5" />} Show
            </button>
          )
        )}
        {error && <span className="text-danger">{error}</span>}
        {error && !masked && (
          <button type="button" onClick={loadMasked} className="text-gold-400 underline-offset-2 hover:underline">
            Try again
          </button>
        )}
      </div>
    </div>
  );
}
