/** Los callback_data de Telegram admiten máximo 64 bytes; un UUID en base64url ocupa 22. */
export function shortId(uuid: string): string {
  return Buffer.from(uuid.replace(/-/g, ""), "hex").toString("base64url");
}

export function expandId(short: string): string | null {
  try {
    const hex = Buffer.from(short, "base64url").toString("hex");
    if (hex.length !== 32) return null;
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  } catch {
    return null;
  }
}
