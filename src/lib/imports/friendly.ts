import { GeminiError } from "../ai/gemini";
import { ImportMigrationError } from "./batches";
import { ImportExtractionError } from "./extract";
import { ImportFileError } from "./files";

/** Mensaje apto para el usuario final; el detalle técnico se registra aparte en logs. */
export function friendlyImportError(err: unknown): string {
  if (err instanceof ImportFileError) return err.message;
  if (err instanceof ImportExtractionError) return err.userMessage;
  if (err instanceof GeminiError) {
    if (err.status === 429) {
      return "Estoy recibiendo muchas consultas ahora mismo. Inténtalo de nuevo en un minuto.";
    }
    return "No pude analizar el contenido en este momento. Inténtalo de nuevo en un rato.";
  }
  if (err instanceof ImportMigrationError) {
    return "El importador no está disponible en este momento. Inténtalo más tarde.";
  }
  return "No pude procesar la importación en este momento. Inténtalo de nuevo en un rato.";
}
