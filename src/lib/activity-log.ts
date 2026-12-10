import { errorMessage } from "@/lib/error-message";
/**
 * Securely dispatches user activity details to the server-side audit logs.
 */
export async function logMemberActivity(action: string, details: Record<string, unknown> = {}) {
  // Supabase Auth records rejected credentials; do not expose a public write
  // endpoint or send an unauthenticated email address for application telemetry.
  if (action === 'AUTH_LOGIN_FAILED') return;
  try {
    await fetch("/api/activity", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ action, details }),
    });
  } catch (err: unknown) {
    console.error("Client logMemberActivity error:", errorMessage(err));
  }
}
