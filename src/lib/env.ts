function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Falta la variable de entorno ${name}. Copia .env.example a .env.local y complétala.`);
  }
  return value;
}

export const env = {
  botToken: () => required("TELEGRAM_BOT_TOKEN"),
  webhookSecret: () => required("TELEGRAM_WEBHOOK_SECRET"),
  appUrl: () => (process.env.NEXT_PUBLIC_APP_URL || "").replace(/\/$/, ""),
  supabaseUrl: () => required("NEXT_PUBLIC_SUPABASE_URL"),
  serviceRoleKey: () => required("SUPABASE_SERVICE_ROLE_KEY"),
  appSecret: () => required("APP_SECRET"),
  cronSecret: () => process.env.CRON_SECRET || "",
  geminiApiKey: () => process.env.GEMINI_API_KEY || "",
  geminiModel: () => process.env.GEMINI_MODEL || "gemini-2.5-flash",
  devLoginCode: () => process.env.DEV_LOGIN_CODE || "",
  isConfigured: () =>
    Boolean(
      process.env.NEXT_PUBLIC_SUPABASE_URL &&
        process.env.SUPABASE_SERVICE_ROLE_KEY &&
        process.env.TELEGRAM_BOT_TOKEN &&
        process.env.APP_SECRET,
    ),
};
