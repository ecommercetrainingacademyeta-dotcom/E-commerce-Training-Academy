"use client";

import Link from "next/link";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { LogoMark } from "@/components/logo";

/**
 * Shown by the admin area when it couldn't check the session (no answer, a timeout or a server error —
 * often the server waking up). The session is probably fine, so the admin can try again instead of being
 * sent to sign in once more.
 */
export function AdminCheckFailed() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-ink px-5 py-12">
      <LogoMark className="mb-8" />
      <div className="card w-full max-w-md p-8 text-center">
        <ShieldAlert className="mx-auto mb-3 h-8 w-8 text-gold-500" />
        <h1 className="font-display text-2xl font-semibold text-parchment">We couldn&apos;t open the admin area</h1>
        <p className="mt-2 text-sm text-parchment-muted">
          We couldn&apos;t check your sign-in just now. The server may still be starting up, which can take up to a minute. You
          don&apos;t need to sign in again.
        </p>
        <button type="button" onClick={() => window.location.reload()} className="btn-gold mt-6 w-full">
          <RefreshCw className="h-4 w-4" aria-hidden /> Try again
        </button>
        <Link href="/admin/login" className="mt-4 inline-block text-xs text-parchment-muted hover:underline">
          Sign in again instead
        </Link>
      </div>
    </div>
  );
}
