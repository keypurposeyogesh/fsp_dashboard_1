// src/proxy.ts
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { roleHome, adminRouteAllowed, authServiceUnavailable } from "@/lib/auth-redirect";
import { REQUIRED_PROFILE_COLUMNS, profileGateRedirect } from "@/lib/profile";
import { contentSecurityPolicy } from "@/lib/content-security-policy";

/**
 * Server-side route protection (the UI hides links, but this is the gate):
 * - /login, /login/admin, /auth/callback: public.
 * - /super-admin/*: super_admin only.
 * - /admin/*: admin or super_admin (except /admin/unauthorized).
 * - everything else in the app: any signed-in, active account whose member
 *   profile is complete. An incomplete profile is held at /profile/edit, so a
 *   member fills it in before reaching the rest of the dashboard. The same
 *   requirement is enforced in the database by complete_daily_task().
 * The role is read from public.users (never from user metadata). Data access
 * is enforced again by RLS and the SECURITY DEFINER RPCs.
 */
const PUBLIC_PATHS = [
  "/login",
  "/login/admin",
  "/auth/callback",
  "/signup",
  "/forgot-password",
  // Reached from the emailed recovery link, before a full session exists.
  "/reset-password",
];

export async function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const nonce = Buffer.from(crypto.randomUUID()).toString('base64');
  const csp = contentSecurityPolicy(nonce, process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NODE_ENV === 'development');
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-nonce', nonce);
  requestHeaders.set('Content-Security-Policy', csp);
  const next = () => {
    const result = NextResponse.next({ request: { headers: requestHeaders } });
    result.headers.set('Content-Security-Policy', csp);
    // HTML containing a per-request nonce must never be shared from cache.
    result.headers.set('Cache-Control', 'private, no-store');
    return result;
  };
  let response = next();
  const redirect = (url: URL) => {
    const result = NextResponse.redirect(url);
    result.headers.set('Content-Security-Policy', csp);
    result.headers.set('Cache-Control', 'private, no-store');
    response.cookies.getAll().forEach(cookie => result.cookies.set(cookie));
    return result;
  };

  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(p + "/"))) {
    return response;
  }

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL ?? "",
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? "",
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          requestHeaders.set('cookie', request.cookies.toString());
          response = next();
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    }
  );

  const isAdminPath = pathname === "/admin" || pathname.startsWith("/admin/");
  const isSuperAdminPath = pathname === "/super-admin" || pathname.startsWith("/super-admin/");

  const { data: { user }, error: userError } = await supabase.auth.getUser();

  if (authServiceUnavailable(userError)) {
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('error', 'auth_unavailable');
    loginUrl.searchParams.set('redirect', pathname + search);
    return redirect(loginUrl);
  }

  if (userError || !user) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("redirect", pathname + search);
    return redirect(loginUrl);
  }

  // select("*") keeps this working before migration 001 adds is_active.
  const { data: profile } = await supabase
    .from("users")
    .select("*")
    .eq("id", user.id)
    .maybeSingle();

  if (profile && profile.is_active === false) {
    const url = new URL("/login", request.url);
    url.searchParams.set("error", "disabled");
    return redirect(url);
  }

  const role = profile?.role?.toString().toLowerCase() ?? "";

  // Organizations has been retired. Old bookmarks return to the account's home.
  if (pathname === '/organizations' || pathname.startsWith('/organizations/')) {
    return redirect(new URL(roleHome(role), request.url));
  }

  if (pathname === "/admin/unauthorized") return response;

  // Administrative accounts use management routes, never personal enrollment.
  if ((role === 'admin' || role === 'super_admin') && !isAdminPath && !isSuperAdminPath) {
    const target = pathname.startsWith('/profile') ? '/admin/account' + pathname
      : pathname === '/settings' ? '/admin/account' : roleHome(role);
    return redirect(new URL(target, request.url));
  }
  if (role === 'admin' && isAdminPath && !adminRouteAllowed(pathname)) {
    return redirect(new URL('/admin', request.url));
  }

  if (isSuperAdminPath && role !== "super_admin") {
    return redirect(new URL(role === "admin" ? "/admin" : "/admin/unauthorized", request.url));
  }

  if (isAdminPath && role !== "admin" && role !== "super_admin") {
    return redirect(new URL("/admin/unauthorized", request.url));
  }

  // Member routes: any signed-in user. A missing profile row is healed on the
  // client by sync_current_user(); the UI then shows least-privileged views.
  //
  // The profile gate, for member-area routes only: administrative accounts
  // have already been redirected to their own section above, and the ones
  // still here are on /admin or /super-admin paths, which the gate ignores.
  if (role === "admin" || role === "super_admin") return response;

  // Read as the signed-in user, so RLS still applies and one member can never
  // see another's row. A missing row counts as incomplete: /profile/edit
  // creates it through sync_current_user() and is itself exempt, so this
  // cannot loop.
  const { data: member, error: memberError } = await supabase
    .from("members")
    .select(REQUIRED_PROFILE_COLUMNS.join(", "))
    .eq("user_id", user.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();

  // A failed read must not lock a member out of their own dashboard; the
  // database still refuses to save a task until the profile is complete.
  if (!memberError) {
    const gate = profileGateRedirect(pathname, member as Record<string, unknown> | null);
    if (gate && gate !== pathname) {
      const url = new URL(gate, request.url);
      url.searchParams.set("reason", "profile_incomplete");
      return redirect(url);
    }
  }

  return response;
}

export const config = {
  // Everything except Next internals, API routes and static files.
  matcher: ["/((?!_next/static|_next/image|api/|favicon.ico|.*\\.(?:png|jpg|jpeg|gif|svg|webp|ico|txt)$).*)"],
};
