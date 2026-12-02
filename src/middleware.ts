import NextAuth from "next-auth";
import { NextResponse } from "next/server";
import { authConfig } from "@/auth.config";
import { safeNextPath } from "@/lib/contacts";

// Edge-safe instance: no database access here.
const { auth } = NextAuth(authConfig);

// Defense-in-depth auth gate: every page already calls requireUser(), but this
// rejects unauthenticated requests at the edge before any server code runs.
export default auth((req) => {
  if (!req.auth?.user && req.nextUrl.pathname !== "/login") {
    const login = new URL("/login", req.nextUrl);
    login.search = "";
    // Someone opening a join link comes back to it after signing in.
    const next = safeNextPath(req.nextUrl.pathname);
    if (next) login.searchParams.set("next", next);
    return NextResponse.redirect(login);
  }
  return NextResponse.next();
});

export const config = {
  // Everything except the NextAuth routes, the cron jobs (no session; each
  // checks CRON_SECRET itself), Next internals, the PWA shell, and static
  // assets (which must stay reachable for an installed offline app).
  matcher: [
    "/((?!api/auth|api/cron/|_next/static|_next/image|manifest.webmanifest|sw.js|offline|favicon.ico|icon-|apple-touch-icon|login-hero|.*\\.(?:png|jpg|jpeg|gif|svg|ico|webp)$).*)",
  ],
};
