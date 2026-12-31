import { useEffect, useState } from "react";

const HOME: Record<string, string> = {
  VENDOR: "/vendor",
  RIDER: "/rider",
  LOGISTICS_COMPANY: "/company",
};

// Shared so the page asks once: two calls at once could both try to rotate the refresh token.
let lookup: Promise<string | null> | null = null;

const findAccount = () =>
  (lookup ??= fetch("/api/auth/me")
    .then((res) => (res.ok ? res.json() : null))
    .then((body) => (body?.data ? (HOME[body.data.role] ?? "/profile") : null))
    .catch(() => null));

/** Where "My Account" goes: undefined while checking, null when signed out. */
export function useAccountLink(): string | null | undefined {
  const [href, setHref] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    findAccount().then(setHref);
  }, []);
  return href;
}
