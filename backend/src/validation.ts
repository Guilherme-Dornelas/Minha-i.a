export class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function requireInteger(value: unknown, name: string): number {
  if (typeof value !== "string" || !/^[1-9]\d*$/.test(value)) {
    throw new HttpError(`${name} inválido.`, 400);
  }
  return Number(value);
}

export function optionalBoolean(value: unknown, name: string, defaultValue: boolean): boolean {
  if (value === undefined) return defaultValue;
  if (typeof value !== "boolean") {
    throw new HttpError(`${name} deve ser booleano.`, 400);
  }
  return value;
}

export function validateVoiceDuration(value: unknown): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 7) {
    throw new HttpError("A duração da gravação deve estar entre 1 e 7 segundos.", 400);
  }
  return value;
}

export function validateImageUpload(filename: unknown, contentBase64: unknown, mimeType?: unknown) {
  if (
    typeof filename !== "string"
    || typeof contentBase64 !== "string"
    || (mimeType !== undefined && typeof mimeType !== "string")
  ) {
    throw new HttpError("Envie uma imagem JPEG, PNG ou WebP.", 400);
  }
  const normalized = filename.replace(/\\/g, "/");
  const name = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (
    normalized !== name
    || name.length > 150
    || !/^[\p{L}\p{N} ._-]+\.(jpg|jpeg|png|webp)$/iu.test(name)
    || contentBase64.length > 14_000_000
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64)
  ) {
    throw new HttpError("Nome ou conteúdo da imagem inválido.", 400);
  }
  const content = Buffer.from(contentBase64, "base64");
  if (content.length === 0 || content.length > 10 * 1024 * 1024) {
    throw new HttpError("A imagem deve ter entre 1 byte e 10 MB.", 400);
  }
  const detectedMime = content[0] === 0xff && content[1] === 0xd8
    ? "image/jpeg"
    : content[0] === 0x89 && content.subarray(1, 4).toString("ascii") === "PNG"
      ? "image/png"
      : content.subarray(0, 4).toString("ascii") === "RIFF"
        && content.subarray(8, 12).toString("ascii") === "WEBP"
        ? "image/webp"
        : null;
  if (!detectedMime) throw new HttpError("O arquivo não contém uma imagem JPEG, PNG ou WebP válida.", 400);
  if (typeof mimeType === "string" && mimeType !== detectedMime) {
    throw new HttpError("O tipo informado não corresponde ao conteúdo da imagem.", 400);
  }
  return { name, content, mimeType: detectedMime };
}

export function validateDocumentUpload(filename: unknown, contentBase64: unknown) {
  if (typeof filename !== "string" || typeof contentBase64 !== "string") {
    throw new HttpError("Envie um arquivo TXT ou PDF.", 400);
  }
  const normalized = filename.replace(/\\/g, "/");
  const name = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (
    normalized !== name
    || name === "."
    || name === ".."
    || name.length > 150
    || !/^[\p{L}\p{N} ._-]+\.(txt|pdf)$/iu.test(name)
    || contentBase64.length > 28_000_000
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64)
  ) {
    throw new HttpError("Nome ou conteúdo do arquivo inválido. Use TXT ou PDF.", 400);
  }
  const content = Buffer.from(contentBase64, "base64");
  if (content.length === 0 || content.length > 20 * 1024 * 1024) {
    throw new HttpError("O arquivo deve ter entre 1 byte e 20 MB.", 400);
  }
  return { name, content };
}

export function validateSpreadsheetUpload(filename: unknown, contentBase64: unknown) {
  if (typeof filename !== "string" || typeof contentBase64 !== "string") {
    throw new HttpError("Envie um arquivo CSV ou XLSX.", 400);
  }
  const normalized = filename.replace(/\\/g, "/");
  const name = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (
    normalized !== name
    || name === "."
    || name === ".."
    || name.length > 150
    || !/^[\p{L}\p{N} ._-]+\.(csv|xlsx)$/iu.test(name)
    || contentBase64.length > 28_000_000
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(contentBase64)
  ) {
    throw new HttpError("Nome ou conteúdo inválido. Use CSV ou XLSX.", 400);
  }
  const content = Buffer.from(contentBase64, "base64");
  if (content.length === 0 || content.length > 20 * 1024 * 1024) {
    throw new HttpError("A planilha deve ter entre 1 byte e 20 MB.", 400);
  }
  return { name, content };
}
