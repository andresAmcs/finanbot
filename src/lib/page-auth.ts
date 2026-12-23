import { redirect } from "next/navigation";
import { getAuthenticatedUserId } from "./auth";
import { getUser } from "./repo";
import type { UserRow } from "./types";

export async function requirePageUser(): Promise<UserRow> {
  const id = await getAuthenticatedUserId();
  if (!id) redirect("/login");
  const user = await getUser(id);
  if (!user) redirect("/login");
  return user;
}
