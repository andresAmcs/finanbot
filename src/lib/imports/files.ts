import ExcelJS from "exceljs";

const MAX_ROWS = 600;
const MAX_CHARS = 60_000;

/** Error con mensaje apto para mostrarse al usuario. */
export class ImportFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImportFileError";
  }
}

function detectDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/, 1)[0] || "";
  const counts: Record<string, number> = { ",": 0, ";": 0, "\t": 0 };
  let inQuotes = false;
  for (const ch of firstLine) {
    if (ch === '"') inQuotes = !inQuotes;
    else if (!inQuotes && ch in counts) counts[ch]++;
  }
  return Object.entries(counts).sort((a, b) => b[1] - a[1])[0][1] > 0
    ? Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]
    : ",";
}

/** Parser CSV/TSV simple con comillas dobles escapadas (""). */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
      cell = "";
      if (rows.length >= MAX_ROWS) return rows;
    } else {
      cell += ch;
    }
  }
  row.push(cell);
  if (row.some((value) => value.trim() !== "")) rows.push(row);
  return rows;
}

export function decodeTextFile(buffer: Buffer): string {
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  if (!utf8.includes("\uFFFD")) return utf8.replace(/^\uFEFF/, "");
  try {
    return new TextDecoder("windows-1252").decode(buffer).replace(/^\uFEFF/, "");
  } catch {
    return utf8.replace(/^\uFEFF/, "");
  }
}

function cellToString(value: ExcelJS.CellValue): string {
  if (value == null) return "";
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? "" : value.toISOString().slice(0, 10);
  }
  if (typeof value === "object") {
    if ("richText" in value && Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? "").join("");
    }
    if ("formula" in value && "result" in value) {
      return cellToString((value as ExcelJS.CellFormulaValue).result as ExcelJS.CellValue);
    }
    if ("text" in value) {
      return String((value as { text?: unknown }).text ?? "");
    }
    if ("error" in value) {
      return "";
    }
  }
  return String(value);
}

async function workbookToText(buffer: Buffer): Promise<string> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer as unknown as ExcelJS.Buffer);
  } catch {
    throw new ImportFileError("No pude leer el archivo de Excel. Verifica que sea un .xlsx válido y no esté protegido con contraseña.");
  }

  const sheets: string[] = [];
  let rowCount = 0;
  for (const sheet of workbook.worksheets) {
    const lines: string[] = [];
    sheet.eachRow({ includeEmpty: false }, (row) => {
      if (rowCount >= MAX_ROWS) return;
      const raw = row.values as ExcelJS.CellValue[];
      const cells: string[] = [];
      for (let c = 1; c < raw.length; c++) {
        cells.push(cellToString(raw[c]).replace(/\s+/g, " ").trim());
      }
      if (cells.some((cell) => cell !== "")) {
        lines.push(cells.join(" | "));
        rowCount++;
      }
    });
    if (lines.length) sheets.push(`Hoja: ${sheet.name}\n${lines.join("\n")}`);
  }
  return sheets.join("\n\n").slice(0, MAX_CHARS);
}

/** Convierte un CSV/TSV/XLSX a texto tabular compacto para pasarlo a Gemini. */
export async function spreadsheetToText(filename: string, buffer: Buffer): Promise<string> {
  const lower = filename.toLowerCase();
  const ext = lower.includes(".") ? lower.slice(lower.lastIndexOf(".")) : "";

  if (ext === ".xlsx") {
    const text = await workbookToText(buffer);
    if (!text.trim()) throw new ImportFileError("El archivo de Excel no tiene datos legibles.");
    return text;
  }
  if (ext === ".xls") {
    throw new ImportFileError("El formato .xls antiguo no está soportado. Guárdalo como .xlsx o .csv e inténtalo de nuevo.");
  }
  if (ext === ".csv" || ext === ".tsv" || ext === ".txt") {
    const decoded = decodeTextFile(buffer);
    const delimiter = ext === ".tsv" ? "\t" : detectDelimiter(decoded);
    const rows = parseDelimited(decoded, delimiter).slice(0, MAX_ROWS);
    const text = rows.map((row) => row.map((cell) => cell.replace(/\s+/g, " ").trim()).join(" | ")).join("\n");
    if (!text.trim()) throw new ImportFileError("El archivo no tiene datos legibles.");
    return text.slice(0, MAX_CHARS);
  }
  throw new ImportFileError("Formato no soportado. Sube un archivo .xlsx o .csv.");
}
