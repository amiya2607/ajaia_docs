// server/importFile.js
//
// Converts an uploaded .txt or .md file into sanitized HTML suitable for
// storing as a document's contentHtml and loading straight into the editor.
//
// Supported types are deliberately limited to .txt and .md (stated in the
// UI and README). Rich formats like .docx need a much heavier parser
// (mammoth.js or similar) for a benefit that is out of scope here.

import { marked } from "marked";
import sanitizeHtml from "sanitize-html";

const SANITIZE_OPTIONS = {
  allowedTags: [
    "h1", "h2", "h3", "p", "br", "strong", "em", "u", "s",
    "ul", "ol", "li", "blockquote", "code", "pre", "a", "span",
  ],
  allowedAttributes: {
    a: ["href", "target", "rel"],
    span: ["class"],
  },
  allowedSchemes: ["http", "https", "mailto"],
};

export class UnsupportedFileTypeError extends Error {}

/**
 * @param {string} filename original filename, used to decide .txt vs .md
 * @param {Buffer|string} buffer file contents
 * @returns {{ title: string, contentHtml: string }}
 */
export function importFileToDocument(filename, buffer) {
  const text = buffer.toString("utf-8");
  const lower = filename.toLowerCase();
  const title = filename.replace(/\.(txt|md|markdown)$/i, "") || "Imported document";

  let rawHtml;
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    rawHtml = marked.parse(text);
  } else if (lower.endsWith(".txt")) {
    // Plain text: preserve paragraph breaks, escape everything else.
    rawHtml = text
      .split(/\r?\n{2,}/)
      .map((para) => `<p>${escapeHtml(para).replace(/\r?\n/g, "<br>")}</p>`)
      .join("");
  } else {
    throw new UnsupportedFileTypeError(
      `Unsupported file type for "${filename}". Only .txt and .md files can be imported.`
    );
  }

  const contentHtml = sanitizeHtml(rawHtml, SANITIZE_OPTIONS);
  return { title, contentHtml };
}

function escapeHtml(str) {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
