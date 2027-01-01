import { useCallback, useEffect, useState } from "react";
import { AUTH_PROOF_DIFFICULTY_BITS, solveAuthProofOfWork } from "./auth-proof-of-work.js";
import { useTurnstile } from "./useTurnstile.js";

const AUTH_CHALLENGE_ENDPOINT = "/api/auth/challenge";
const FALLBACK_READY_MESSAGE = "Cloudflare verification is unavailable. A first-party browser check is ready.";
const FALLBACK_LOADING_MESSAGE = "Preparing first-party browser security verification…";
const FALLBACK_ERROR_MESSAGE = "Browser security verification could not start. Refresh the page or try again.";

export function useAccountBotVerification(action) {
  const turnstile = useTurnstile(action);
  const [fallbackActive, setFallbackActive] = useState(false);
  const [fallback, setFallback] = useState({ status: "idle", challenge: null, message: "" });

  const loadFallbackChallenge = useCallback(async () => {
    setFallbackActive(true);
    setFallback({ status: "loading", challenge: null, message: FALLBACK_LOADING_MESSAGE });
    try {
      const response = await fetch(`${AUTH_CHALLENGE_ENDPOINT}?action=${encodeURIComponent(action)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || data.method !== "proof-of-work" || typeof data.challenge !== "string"
        || data.difficultyBits !== AUTH_PROOF_DIFFICULTY_BITS || !Number.isSafeInteger(data.expiresAt)
        || data.expiresAt <= Date.now()) throw new Error("Invalid browser verification challenge.");
      const challenge = {
        token: data.challenge,
        difficultyBits: data.difficultyBits,
        expiresAt: data.expiresAt,
      };
      setFallback({ status: "ready", challenge, message: FALLBACK_READY_MESSAGE });
      return challenge;
    } catch {
      setFallback({ status: "error", challenge: null, message: FALLBACK_ERROR_MESSAGE });
      throw new Error(FALLBACK_ERROR_MESSAGE);
    }
  }, [action]);

  useEffect(() => {
    if (turnstile.status !== "error") return undefined;
    let active = true;
    loadFallbackChallenge().catch(() => {
      if (active) setFallback(current => current.status === "error" ? current : { status: "error", challenge: null, message: FALLBACK_ERROR_MESSAGE });
    });
    return () => { active = false; };
  }, [loadFallbackChallenge, turnstile.status]);

  const requestFallbackToken = useCallback(async ({ forceFresh = true } = {}) => {
    setFallbackActive(true);
    let challenge = !forceFresh && fallback.status === "ready" ? fallback.challenge : null;
    if (!challenge || challenge.expiresAt <= Date.now() + 5_000) challenge = await loadFallbackChallenge();
    const proof = await solveAuthProofOfWork(challenge.token, challenge.difficultyBits);
    return { provider: "proof-of-work", challenge: challenge.token, proof };
  }, [fallback, loadFallbackChallenge]);

  const requestToken = useCallback(async () => {
    if (!fallbackActive && turnstile.status === "ready") {
      try {
        return { provider: "turnstile", token: await turnstile.requestToken() };
      } catch {
        return requestFallbackToken({ forceFresh: false });
      }
    }
    if (fallbackActive || turnstile.status === "error") return requestFallbackToken({ forceFresh: false });
    throw new Error("Security verification is still loading. Please wait and try again.");
  }, [fallbackActive, requestFallbackToken, turnstile.requestToken, turnstile.status]);

  const reset = useCallback(() => {
    turnstile.reset();
    if (fallbackActive) loadFallbackChallenge().catch(() => {});
  }, [fallbackActive, loadFallbackChallenge, turnstile.reset]);

  const provider = fallbackActive || turnstile.status === "error" ? "proof-of-work" : "turnstile";
  const status = provider === "proof-of-work"
    ? fallback.status === "idle" ? "loading" : fallback.status
    : turnstile.status;
  const message = provider === "proof-of-work"
    ? fallback.message || FALLBACK_LOADING_MESSAGE
    : turnstile.message;

  return {
    containerRef: turnstile.containerRef,
    status,
    provider,
    message,
    requestToken,
    requestFallbackToken,
    reset,
  };
}
