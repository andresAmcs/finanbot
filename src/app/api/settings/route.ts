import { NextResponse } from "next/server";
import { z } from "zod";
import { apiError, isErrorResponse, requireApiUser } from "@/lib/api";
import { getUser, updateUserSettings } from "@/lib/repo";
import type { UserSettings } from "@/lib/types";

const SettingsSchema = z.object({
  reminder_enabled: z.boolean().optional(),
  reminder_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  summary_enabled: z.boolean().optional(),
  summary_frequency: z.enum(["daily", "weekly"]).optional(),
  summary_time: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  summary_weekday: z.number().int().min(0).max(6).optional(),
  budget_alert_pct: z.number().int().min(10).max(200).optional(),
  global_budget: z.number().nonnegative().optional(),
  llm_enabled: z.boolean().optional(),
  notifications_enabled: z.boolean().optional(),
});

export async function GET() {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const user = await getUser(auth);
    return NextResponse.json({ ok: true, settings: user?.settings ?? null, user });
  } catch (err) {
    return apiError(err);
  }
}

export async function PATCH(request: Request) {
  const auth = await requireApiUser();
  if (isErrorResponse(auth)) return auth;
  try {
    const patch = SettingsSchema.parse(await request.json()) as Partial<UserSettings>;
    const user = await updateUserSettings(auth, patch);
    return NextResponse.json({ ok: true, settings: user.settings });
  } catch (err) {
    return apiError(err);
  }
}
