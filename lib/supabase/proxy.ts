import { createServerClient } from "@supabase/ssr"
import { NextResponse, type NextRequest } from "next/server"

const INVESTOR_SESSION_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000

export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({
    request,
  })

  // With Fluid compute, don't put this client in a global environment
  // variable. Always create a new one on each request.
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      // Secure cookies in production; not in dev, so localhost still works.
      cookieOptions: { secure: process.env.NODE_ENV === "production" },
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = NextResponse.next({
            request,
          })
          cookiesToSet.forEach(({ name, value, options }) => supabaseResponse.cookies.set(name, value, options))
        },
      },
    },
  )

  // Do not run code between createServerClient and supabase.auth.getUser().
  // A simple mistake could make it very hard to debug issues with users being
  // randomly logged out.
  const {
    data: { user: verifiedUser },
  } = await supabase.auth.getUser()
  let user = verifiedUser

  // Non-admin sessions last 14 days from the last real sign-in, with no idle
  // logout. last_sign_in_at only changes on an actual sign-in, not on token
  // refresh, so it is a stable anchor for the cap. Admin sessions are exempt
  // here; they keep their own stricter handling. The role lookup runs only once
  // a session is past the cap, so ordinary requests pay no extra query.
  if (user?.last_sign_in_at) {
    const signedInAt = Date.parse(user.last_sign_in_at)
    if (Number.isFinite(signedInAt) && Date.now() - signedInAt > INVESTOR_SESSION_MAX_AGE_MS) {
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", user.id)
        .maybeSingle()
      // On a lookup error, leave the session alone and retry on the next
      // request rather than signing out an admin because of a transient failure.
      if (!profileError && profile?.role !== "admin") {
        // "local" ends only this browser's session, not the user's other devices.
        await supabase.auth.signOut({ scope: "local" })
        user = null
      }
    }
  }

  // Gate the admin dashboard server-side so it cannot be reached by direct URL.
  if (request.nextUrl.pathname.startsWith("/admin")) {
    // Unauthenticated visitors go to login.
    if (!user) {
      const url = request.nextUrl.clone()
      url.pathname = "/login"
      url.searchParams.set("redirect", request.nextUrl.pathname)
      return NextResponse.redirect(url)
    }
    // Authenticated non-admins (investors) are sent to the marketplace.
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .maybeSingle()
    if (profile?.role !== "admin") {
      const url = request.nextUrl.clone()
      url.pathname = "/properties"
      return NextResponse.redirect(url)
    }

    // Admin two-factor gate. Admin/VA accounts must reach assurance level aal2
    // (a verified TOTP factor confirmed this session) before touching the
    // dashboard. If they have not, send them to the enrollment/challenge page.
    // That page is itself under /admin, so it is excluded to avoid a redirect
    // loop — an unauthenticated or non-admin visitor still can't reach it
    // because both checks above run first.
    if (!request.nextUrl.pathname.startsWith("/admin/mfa")) {
      const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel()
      if (aal && aal.currentLevel !== "aal2") {
        const url = request.nextUrl.clone()
        url.pathname = "/admin/mfa"
        url.search = ""
        return NextResponse.redirect(url)
      }
    }
  }

  // IMPORTANT: You *must* return the supabaseResponse object as it is.
  return supabaseResponse
}
