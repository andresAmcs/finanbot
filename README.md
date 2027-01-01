# Mis Finanzas · COP + Telegram

Gestor de finanzas personal en pesos colombianos con **registro por lenguaje natural en Telegram**, **app web** y **notificaciones automáticas**. Pensado para desplegarse gratis en **Vercel + Supabase**.

## Qué incluye

- **Bot de Telegram**: escribes `café 3.500 nequi`, `pagué arriendo 1.200.000 ayer débito`, `recibí nómina 4.200.000`, `transferí 50.000 de efectivo a nequi`, `taxi 18k hoy`.
- **Confirmación inmediata** con botones para cambiar categoría, cambiar cuenta o deshacer.
- **Notificaciones**: confirmación al registrar, recordatorio diario de registrar gastos, resumen diario/semanal, alertas de presupuesto (80% y exceso), recordatorios de pagos recurrentes (con botón Sí/No) y aviso de pago de tarjeta de crédito.
- **Parser híbrido**: reglas locales sin coste para la mayoría de frases + Gemini opcional (capa gratuita) para lenguaje libre. Si no hay una señal clara de gasto o ingreso (ej. «faltan los 20000 de mi mamá»), el bot pregunta con botones **Es un gasto / Es un ingreso / Cancelar** antes de registrar.
- **Puesta a punto (onboarding)**: checklist de 3 pasos en la web y en Telegram (saldos iniciales en bloque, gastos recurrentes con plantillas y primeros movimientos/importación), omisible en cualquier momento.
- **Recurrentes fáciles**: plantillas rápidas en web y Telegram (arriendo, servicios, internet, streaming, transporte, nómina, aseo, seguros), botón **Hacer recurrente** en cada movimiento del bot y creación por lenguaje natural («arriendo 1.200.000 cada mes el día 5») con confirmación.
- **Préstamos y deudas**: vista `/prestamos` en la web con simulador (calcular cuota, plazo, tasa o capital; tasa EA o mensual), creación de préstamos propios o dinero que me deben, tabla de amortización, registro de pagos por cuota con confirmación, abonos extra a capital recalculando plazo o cuota, recordatorios de cuotas por Telegram con botón de pago y resumen de saldo/cuotas restantes en `/resumen`, resumen diario/semanal, dashboard y contexto del asistente IA.
- **Lukitas (asistente financiero IA)**: pestaña `/lukitas` en la web con chat persistente y memoria de conversación, además de las preguntas libres por Telegram. Lukitas habla siempre en primera persona, conoce tus cuentas, movimientos, presupuestos, recurrentes y préstamos, da consejos y estima préstamos hipotéticos con la fórmula de cuota fija (aclarando que es una estimación).
- **Asistente IA**: con `GEMINI_API_KEY` y la IA activada, puedes preguntar libremente sobre tus finanzas desde Telegram (ej. «¿en qué gasté más este mes?», «¿cómo voy con mi presupuesto?») y responde con tus datos reales.
- **Importar con confirmación**: envía al bot una **nota de voz**, una **foto** de tu cuaderno o un **Excel (.xlsx)/CSV**, o sube el archivo/foto desde **Movimientos → 📥 Importar** en la web. Gemini extrae los movimientos, ves una vista previa con totales y advertencias, y nada se guarda hasta pulsar **Confirmar** (o **Cancelar**).
- **Importar recurrentes respetando instrucciones**: si en el pie de foto/mensaje o en el contexto web escribes “recurrentes”, “cada mes” o “gastos fijos”, la IA extrae conceptos recurrentes con su día de pago (por defecto día 1), obedece filtros e instrucciones del usuario (ej. “ignora fechas del cuadro”, “de los WANTS solo toma Espacio”) y muestra una vista previa con botón **Crear recurrentes**. En Telegram, la vista previa de cualquier importación normal también ofrece **Guardar como recurrentes**.
- **Limpiar todo con backup de 24 horas**: desde **Ajustes → Limpiar todo** se eliminan todos los movimientos, cuentas, categorías, presupuestos y recurrentes, dejando la cuenta con los valores por defecto en 0. Antes de limpiar se guarda un backup restaurable durante 24 horas; al vencer, el cron elimina el backup automáticamente y la limpieza pasa a ser irreversible.
- **App web** con **registro normal (correo + contraseña)** y también acceso con **código de un solo uso** desde `/login` del bot (sin widget de Telegram): dashboard con gráficos, tabla de movimientos con filtros y CSV, presupuestos por categoría, cuentas y transferencias, reglas recurrentes y ajustes de notificaciones.
- **Vinculación posterior con Telegram**: entra con correo/contraseña, genera un código en *Ajustes → Vincular Telegram* y envía `/vincular CODIGO` al bot; la fusión de cuentas, categorías, movimientos y recurrentes ocurre en una sola transacción de Postgres (sin estados parciales ni código gastado si falla). El bot solo atiende chats privados y los intentos de acceso/vinculación tienen límite persistente.
- **Zona horaria** `America/Bogota` y formato COP en todos los mensajes.
- Horarios y frecuencia de avisos **configurables desde `/ajustes` en el bot o en la app web**.

---

## Puesta en marcha (paso a paso)

### 1. Crear el bot de Telegram

1. Habla con [@BotFather](https://t.me/BotFather) y envía `/newbot`.
2. Guarda el **token** (`TELEGRAM_BOT_TOKEN`) y el **usuario del bot** sin `@` (`NEXT_PUBLIC_TELEGRAM_BOT_USERNAME`).
3. Genera `TELEGRAM_WEBHOOK_SECRET` con `node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"`. Telegram solo acepta en ese secreto letras, números, `_` y `-` (sin `:` ni otros símbolos; por eso **no** sirve el token del bot).
4. Abre el chat con tu bot y envía `/start` **después** de configurar el webhook (paso 5). Eso vincula tu ID de Telegram y siembra las 5 cuentas y categorías iniciales.

> **Acceso a la web:** en `/login` puedes **crear cuenta con correo y contraseña** (mínimo 8 caracteres) o entrar con el código de 6 dígitos que te da `/login` en el bot (o el botón *🔐 Código para entrar a la web*). No hace falta configurar `/setdomain` ni el widget de Telegram. Si empiezas con correo, vincula Telegram más tarde desde *Ajustes → Vincular Telegram* y enviando `/vincular CODIGO` al bot.

### 2. Crear el proyecto en Supabase

1. Crea un proyecto gratuito en [supabase.com](https://supabase.com) (región cercana, p. ej. *South America (São Paulo)*).
2. En **SQL Editor**, pega y ejecuta en orden [`001_init.sql`](supabase/migrations/001_init.sql), [`002_login_codes.sql`](supabase/migrations/002_login_codes.sql) (códigos de acceso), [`003_web_accounts.sql`](supabase/migrations/003_web_accounts.sql) (cuentas de correo/contraseña), [`004_link_atomic.sql`](supabase/migrations/004_link_atomic.sql) (vinculación atómica y límite de intentos persistente), [`005_import_batches.sql`](supabase/migrations/005_import_batches.sql) (lotes de importación pendientes y confirmación atómica) y [`006_clear_finance_data.sql`](supabase/migrations/006_clear_finance_data.sql) (limpiar todo con backup de 24 horas y restauración) y [`007_pending_movements.sql`](supabase/migrations/007_pending_movements.sql) (aclaraciones pendientes de gasto vs ingreso), [`008_onboarding_recurring.sql`](supabase/migrations/008_onboarding_recurring.sql) (puesta a punto, saldos iniciales en bloque y borradores de recurrentes) y [`009_loans.sql`](supabase/migrations/009_loans.sql) (préstamos, cuotas, pagos, abonos extra y respaldo actualizado) y [`010_lukitas_messages.sql`](supabase/migrations/010_lukitas_messages.sql) (historial de Lukitas en la web) y [`011_recurring_import_batches.sql`](supabase/migrations/011_recurring_import_batches.sql) (importación de conceptos recurrentes con confirmación). Si ya ejecutaste las anteriores, basta con `011_recurring_import_batches.sql` y el bloque final de `GRANT ALL ... TO service_role`.
3. Copia las dos credenciales:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`: está en **Project Settings → General** (arriba, `https://<project-ref>.supabase.co`) o pulsando el botón **Connect** en la cabecera del proyecto.
   - **Secret key** → `SUPABASE_SERVICE_ROLE_KEY`: en **Project Settings → API Keys**, dentro de **Secret keys** (empieza por `sb_secret_...`; si ves una *legacy* `service_role` JWT, también sirve). Nunca la pongas en variables `NEXT_PUBLIC_` ni la compartas. La *Publishable key* **no** sirve para este proyecto.

### 3. Configurar variables de entorno

```bash
cp .env.example .env.local
```

Completa `.env.local`:

| Variable | Dónde obtenerla |
| --- | --- |
| `TELEGRAM_BOT_TOKEN` | @BotFather |
| `NEXT_PUBLIC_TELEGRAM_BOT_USERNAME` | @BotFather (sin `@`) |
| `TELEGRAM_WEBHOOK_SECRET` | Inventa una cadena larga y aleatoria |
| `NEXT_PUBLIC_APP_URL` | URL de Vercel, ej. `https://finanzas-xyz.vercel.app` |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → API |
| `APP_SECRET` | `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `CRON_SECRET` | Otra cadena aleatoria (Vercel también la genera; defínela tú para probar en local) |
| `GEMINI_API_KEY` | **Opcional** · [aistudio.google.com](https://aistudio.google.com/app/apikey) |
| `GEMINI_MODEL` | Opcional · por defecto `gemini-3.5-flash-lite` (vigente en capa gratuita; los modelos retirados como `gemini-2.5-flash` se remapean solos) |

### 4. Probar en local

```bash
npm install
npm run typecheck
npm test
npm run dev
```

Entra en `http://localhost:3000/login` creando una cuenta con correo/contraseña, o con el código que te da `/login` en el bot. Para unir una cuenta de correo con el bot, usa *Ajustes → Vincular Telegram* y `/vincular CODIGO`.
Para que el bot te responda localmente necesitas una URL pública (p. ej. `ngrok http 3000`), configurar `NEXT_PUBLIC_APP_URL` con ella y registrar el webhook:

```bash
curl -X POST http://localhost:3000/api/telegram/set-webhook \
  -H "x-setup-secret: TU_APP_SECRET"
```

Puedes forzar la ejecución de notificaciones desde **Ajustes → Ejecutar tareas** o con `/probar` en el bot.

### 5. Desplegar en Vercel

1. Sube el proyecto a GitHub y créalo en [vercel.com](https://vercel.com).
2. Añade **todas** las variables de entorno en *Project Settings → Environment Variables*.
3. `vercel.json` ya incluye un Cron diario (`0 1 * * *`, compatible con Vercel Hobby) que despacha avisos según la hora de Bogotá configurada por usuario; para horarios distintos usa un cron externo (ver notas abajo).
4. Tras el despliegue, registra el webhook de Telegram:

```bash
curl -X POST https://TU-APP.vercel.app/api/telegram/set-webhook \
  -H "x-setup-secret: TU_APP_SECRET"
```

5. Envía `/start` a tu bot y prueba `/login`; con el código de 6 dígitos entra en `https://TU-APP.vercel.app/login`.

### 6. (Opcional) Activar IA (Gemini) para preguntas y frases libres

1. Consigue una clave gratuita en [Google AI Studio](https://aistudio.google.com/apikey).
2. Añade `GEMINI_API_KEY` en Vercel (y en `.env.local` si pruebas en local) y haz redeploy.
3. Activa la IA en **⚙️ Ajustes → 🤖 IA** (Telegram) o en la app web → Ajustes.

Con la IA activada puedes escribir preguntas libres en el chat, por ejemplo «¿en qué gasté más este mes?», «¿cómo voy con mi presupuesto?» o «¿cuánto llevo gastado en comida?». El bot arma un contexto con tus cuentas, presupuestos, recurrentes y movimientos recientes y se lo envía a Gemini; los mensajes que parecen un movimiento (`café 3.500 nequi`) se siguen registrando con las reglas locales (Gemini solo apoya cuando las reglas no están seguras). Sin `GEMINI_API_KEY` o con la IA desactivada, el bot responde con las opciones disponibles. El consumo en la capa gratuita es bajo porque solo se llama cuando escribes una consulta.

### 7. Importar desde Excel/CSV, fotos o notas de voz

Requiere la IA activada (`GEMINI_API_KEY` + ajuste 🤖 IA) y la migración `005_import_batches.sql` ejecutada.

- **Telegram:** envía una nota de voz, una foto de tu cuaderno o un documento `.xlsx`/`.csv` (también acepta `.tsv`/`.txt`). El bot descarga el archivo, Gemini extrae los movimientos y responde con una vista previa (cantidad, totales, detalle y advertencias) y botones **✅ Confirmar** / **❌ Cancelar**. Hasta que confirmas no se guarda nada; al confirmar se insertan todos los movimientos en una sola transacción y se recalculan saldos.
- **Web:** entra en **Movimientos → 📥 Importar** (abre un modal dentro de la vista), sube un `.xlsx`, `.csv` o una foto, revisa la vista previa y confirma o cancela.
- **Flexibilidad:** Gemini detecta columnas y formatos variables; los movimientos se normalizan a `fecha | tipo | monto | descripción | categoría | cuenta`, mapeando a tus cuentas/categorías existentes (si no coinciden, usa la categoría/cuenta por defecto y lo marca con ⚠️).
- **Límites:** Telegram permite descargar archivos de hasta 20 MB; en la web el máximo es 4 MB (las fotos grandes se comprimen en el navegador). El formato antiguo `.xls` no está soportado: guárdalo como `.xlsx` o `.csv`.
- **Privacidad:** el archivo/imagen/audio se envía a Gemini solo cuando tienes la IA activada. Los lotes pendientes se guardan en `import_batches` (no se insertan movimientos hasta confirmar).

---

## Comandos del bot

| Comando | Qué hace |
| --- | --- |
| `/start` | Vincula tu cuenta y crea cuentas/categorías iniciales |
| `/ayuda` | Ejemplos de lenguaje natural, preguntas IA e importación |
| `/resumen [YYYY-MM]` | Ingresos, gastos, balance y desglose del mes |
| `/cuentas` | Saldos de todas tus cuentas |
| `/presupuestos` | Estado de los presupuestos del mes |
| `/recurrentes` / `/pendientes` | Reglas recurrentes y confirmaciones pendientes |
| `/ajustes` | Horarios, frecuencia, presupuesto global e IA |
| `/deshacer` | Elimina el último movimiento registrado |
| `/probar` | Ejecuta las tareas de notificación al instante |
| `/login` | Genera un código de 6 dígitos para entrar a la app web |
| `/vincular CODIGO` | Une este chat con tu cuenta web (código desde *Ajustes → Vincular Telegram*) |

## Notas y límites del plan gratuito

- **Supabase Free** pausa el proyecto tras 7 días sin actividad; cualquier uso del bot o la web lo reactiva automáticamente (puede tardar unos segundos).
- **Vercel Hobby** solo permite un Cron al día; por eso `vercel.json` programa `0 1 * * *` (01:00 UTC = 20:00 Bogotá) y `/api/cron/run` decide qué avisos tocan según la hora `America/Bogota` de cada usuario. Para que funcionen **todos** los horarios configurables gratis, crea un trabajo en [cron-job.org](https://console.cron-job.org/) con:
  - **URL:** `https://TU-APP.vercel.app/api/cron/run` (método GET)
  - **Advanced → Headers:** `Authorization: Bearer TU_CRON_SECRET` (el mismo valor de `CRON_SECRET` en Vercel)
  - **Schedule:** cada 15 minutos (`*/15 * * * *`) o cada 5 minutos si tu plan de cron-job.org lo permite; las ejecuciones sin avisos pendientes no hacen nada y no envían mensajes. Los recordatorios y resúmenes se envían en la primera pasada posterior a la hora configurada (no exigen coincidencia exacta al minuto), una sola vez al día gracias a `notifications_log`.
  O pasa al plan Pro y cambia el schedule en `vercel.json`.
- **No hay sincronización bancaria**: los saldos se derivan de los movimientos que registras por chat o por la web.
- Todos los datos viven en **tu propio proyecto de Supabase**; no se envían a ningún tercero salvo la llamada opcional a Gemini cuando activas la IA.
