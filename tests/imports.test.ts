import assert from "node:assert/strict";
import { test } from "node:test";
import ExcelJS from "exceljs";
import { GeminiError } from "../src/lib/ai/gemini";
import { ImportMigrationError } from "../src/lib/imports/batches";
import { ImportExtractionError, isRecurringRequest, summarizeImport } from "../src/lib/imports/extract";
import { ImportFileError, parseDelimited, spreadsheetToText } from "../src/lib/imports/files";
import { friendlyImportError } from "../src/lib/imports/friendly";
import { formatImportPreview } from "../src/lib/imports/presentation";
import type { ImportItem } from "../src/lib/types";

test("detecta intención de guardar como recurrentes en el contexto del mensaje", () => {
  assert.equal(isRecurringRequest("estos son mis gastos recurrentes, ignora las fechas del cuadro"), true);
  assert.equal(isRecurringRequest("pagos fijos mensuales"), true);
  assert.equal(isRecurringRequest("la factura se paga el 15 de cada mes"), true);
  assert.equal(isRecurringRequest("factura de la luz de marzo"), false);
  assert.equal(isRecurringRequest(null), false);
});

test("parseDelimited maneja comillas, punto y coma y saltos de línea", () => {
  const csv = 'fecha;descripcion;monto\r\n2026-12-01;"Café ""La 14""";"3.500"\r\n2026-12-02;Taxi;18000\r\n';
  const rows = parseDelimited(csv, ";");
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1], ["2026-12-01", 'Café "La 14"', "3.500"]);
  assert.deepEqual(rows[2], ["2026-12-02", "Taxi", "18000"]);
});

test("spreadsheetToText lee CSV y XLSX", async () => {
  const csv = Buffer.from("\uFEFFFecha,Descripción,Monto\n2026-12-01,Café,3500\n", "utf8");
  const csvText = await spreadsheetToText("movimientos.csv", csv);
  assert.match(csvText, /2026-12-01 \| Café \| 3500/);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Movimientos");
  ws.addRow(["Fecha", "Descripción", "Monto", "Tipo"]);
  ws.addRow([new Date(Date.UTC(2026, 11, 1)), "Café", 3500, "Gasto"]);
  const buffer = Buffer.from(await wb.xlsx.writeBuffer());
  const xlsxText = await spreadsheetToText("movimientos.xlsx", buffer);
  assert.match(xlsxText, /Hoja: Movimientos/);
  assert.match(xlsxText, /2026-12-01 \| Café \| 3500 \| Gasto/);
});

test("spreadsheetToText rechaza formatos no soportados con mensaje claro", async () => {
  await assert.rejects(
    () => spreadsheetToText("viejo.xls", Buffer.from("abc")),
    (err: unknown) => err instanceof ImportFileError && /\.xlsx o \.csv/.test(err.message),
  );
  await assert.rejects(
    () => spreadsheetToText("foto.pdf", Buffer.from("abc")),
    (err: unknown) => err instanceof ImportFileError && /Formato no soportado/.test(err.message),
  );
});

test("summarizeImport y vista previa calculan totales y escapan HTML", () => {
  const items: ImportItem[] = [
    {
      type: "expense",
      amount: 3500,
      description: "Café",
      occurred_on: "2026-12-01",
      category_id: null,
      category_name: "Alimentación",
      account_id: "acc",
      account_name: "Efectivo",
      warning: null,
    },
    {
      type: "income",
      amount: 4200000,
      description: "Nómina <script>",
      occurred_on: "2026-12-05",
      category_id: null,
      category_name: "Ingresos",
      account_id: "acc",
      account_name: "Efectivo",
      warning: "Sin fecha en el origen",
    },
  ];
  const summary = summarizeImport(items);
  assert.equal(summary.count, 2);
  assert.equal(summary.incomeTotal, 4200000);
  assert.equal(summary.expenseTotal, 3500);
  assert.equal(summary.warnings, 1);

  const preview = formatImportPreview("telegram_file", "mov.xlsx", items);
  assert.match(preview, /Nada se ha guardado todavía/);
  assert.match(preview, /&lt;script&gt;/);
  assert.match(preview, /Advertencias: 1/);
});

test("friendlyImportError no filtra detalles técnicos al usuario", () => {
  assert.equal(friendlyImportError(new ImportFileError("Formato no soportado.")), "Formato no soportado.");
  assert.equal(
    friendlyImportError(new ImportExtractionError("No pude interpretar el contenido extraído.")),
    "No pude interpretar el contenido extraído.",
  );
  const gemini = friendlyImportError(new GeminiError("models/foo is not found", 404));
  assert.doesNotMatch(gemini, /GEMINI|modelo|404|foo/i);
  const migration = friendlyImportError(new ImportMigrationError());
  assert.doesNotMatch(migration, /migración|SQL|005|Supabase/i);
});
