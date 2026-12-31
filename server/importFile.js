// server/importFile.js
//
// Converts an uploaded .txt, .md, or .docx file into sanitized HTML suitable
// for storing as a document's contentHtml and loading straight into the
// editor.
//
// .docx support uses mammoth, which maps Word's style names (e.g. "Heading
// 1") to semantic HTML rather than trying to preserve exact visual
// formatting. Two things are deliberately dropped, not silently lost:
// tables (the editor's Quill instance has no table support, so table markup
// would render as broken HTML) collapse to plain paragraphs, and embedded
// images are stripped by the sanitizer (keeping imports lightweight and
// avoiding base64-inflated documents). Both are noted in ARCHITECTURE.md.

import { marked } from "marked";
import sanitizeHtml from "sanitize-html";
import mammoth from "mammoth";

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
 * @param {string} filename original filename, used to decide .txt vs .md vs .docx
 * @param {Buffer|string} buffer file contents
 * @returns {Promise<{ title: string, contentHtml: string }>}
 */
export async function importFileToDocument(filename, buffer) {
  const lower = filename.toLowerCase();
  const title = filename.replace(/\.(txt|md|markdown|docx)$/i, "") || "Imported document";

  let rawHtml;
  if (lower.endsWith(".md") || lower.endsWith(".markdown")) {
    const text = buffer.toString("utf-8");
    rawHtml = marked.parse(text);
  } else if (lower.endsWith(".txt")) {
    // Plain text: preserve paragraph breaks, escape everything else.
    const text = buffer.toString("utf-8");
    rawHtml = text
      .split(/\r?\n{2,}/)
      .map((para) => `<p>${escapeHtml(para).replace(/\r?\n/g, "<br>")}</p>`)
      .join("");
  } else if (lower.endsWith(".docx")) {
    const nodeBuffer = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
    let result;
    try {
      result = await mammoth.convertToHtml({ buffer: nodeBuffer });
    } catch {
      // mammoth throws on anything that isn't a well-formed .docx (a zip
      // with the expected parts) -- surface this as a 400, same as any
      // other bad upload, rather than a 500.
      throw new UnsupportedFileTypeError(`"${filename}" doesn't look like a valid .docx file.`);
    }
    rawHtml = result.value;
    if (!rawHtml || !rawHtml.trim()) {
      throw new UnsupportedFileTypeError(
        `"${filename}" doesn't look like a valid .docx file (no readable content found).`
      );
    }
  } else {
    throw new UnsupportedFileTypeError(
      `Unsupported file type for "${filename}". Only .txt, .md, and .docx files can be imported.`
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
