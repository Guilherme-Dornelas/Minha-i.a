import assert from "node:assert/strict";
import test from "node:test";
import {
  HttpError,
  optionalBoolean,
  requireInteger,
  validateVoiceDuration,
  validateDocumentUpload,
  validateSpreadsheetUpload,
} from "../src/validation.js";

test("validates positive numeric route identifiers", () => {
  assert.equal(requireInteger("12", "Conversa"), 12);
  assert.throws(() => requireInteger("0", "Conversa"), HttpError);
  assert.throws(() => requireInteger("1e2", "Conversa"), HttpError);
});

test("limits voice capture duration to seven whole seconds", () => {
  assert.equal(validateVoiceDuration(1), 1);
  assert.equal(validateVoiceDuration(7), 7);
  for (const value of [0, 8, 7.5, "7", null]) {
    assert.throws(() => validateVoiceDuration(value), HttpError);
  }
});

test("validates optional filesystem policy flags as booleans with secure defaults", () => {
  assert.equal(optionalBoolean(undefined, "allowFilesystem", false), false);
  assert.equal(optionalBoolean(true, "allowFilesystem", false), true);
  for (const value of ["true", 1, null]) {
    assert.throws(() => optionalBoolean(value, "allowFilesystem", false), HttpError);
  }
});

test("accepts a small Portuguese TXT upload and returns decoded bytes", () => {
  const uploaded = validateDocumentUpload("anotação.txt", Buffer.from("conteúdo").toString("base64"));
  assert.equal(uploaded.name, "anotação.txt");
  assert.equal(uploaded.content.toString("utf8"), "conteúdo");
});

test("rejects unsafe names, unsupported types, and malformed content", () => {
  for (const [filename, body] of [
    ["../fora.txt", "YQ=="],
    ["C:\\fora.txt", "YQ=="],
    [".env", "YQ=="],
    ["arquivo.exe", "YQ=="],
    ["arquivo.txt", "not-base64!"],
  ]) {
    assert.throws(() => validateDocumentUpload(filename, body), HttpError);
  }
});

test("validates CSV/XLSX uploads with the same path and size limits", () => {
  const uploaded = validateSpreadsheetUpload("dados.csv", Buffer.from("a,b").toString("base64"));
  assert.equal(uploaded.name, "dados.csv");
  assert.equal(uploaded.content.toString("utf8"), "a,b");
  assert.throws(() => validateSpreadsheetUpload("..\\outside.xlsx", "eA=="), HttpError);
  assert.throws(() => validateSpreadsheetUpload("planilha.xlsm", "eA=="), HttpError);
});
