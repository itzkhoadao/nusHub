import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { PDFParse } from "pdf-parse";
import type {
  FetchedKnowledgeDocument,
  ParsedKnowledgeDocument,
} from "./types";
import { KnowledgeSourcePolicyError } from "./sourceRegistry";

export async function parseKnowledgeDocument(
  fetched: FetchedKnowledgeDocument,
  input: {
    effectiveAt?: string;
    metadata: Record<string, string>;
    title?: string;
  },
): Promise<ParsedKnowledgeDocument> {
  const parsed =
    fetched.contentType === "text/html"
      ? parseHtml(fetched.bytes)
      : await parsePdf(fetched.bytes);
  const content = normalizeText(parsed.content);
  if (content.length < 40) {
    throw new KnowledgeSourcePolicyError(
      "SOURCE_DOCUMENT_EMPTY",
      "The source did not contain enough readable text to publish.",
    );
  }

  return {
    canonicalUrl: fetched.canonicalUrl,
    content,
    contentType: fetched.contentType,
    effectiveAt: input.effectiveAt ?? null,
    etag: fetched.etag,
    fetchedAt: fetched.fetchedAt,
    lastModified: fetched.lastModified,
    metadata: { ...input.metadata },
    title: normalizeInline(input.title ?? parsed.title ?? fallbackTitle(fetched.canonicalUrl)),
  };
}

const excludedTags = new Set(["script","style","noscript","template","svg","form","nav","header","footer"]);
const blockTags = new Set(["h1","h2","h3","h4","h5","h6","p","li","th","td"]);

function* descendants(root: Html.Node, exclude = false): Generator<Html.Node> {
  const stack: Html.Node[] = [root];
  while (stack.length) {
    const node = stack.pop()!;
    if (exclude && "tagName" in node && excludedTags.has(node.tagName)) continue;
    yield node;
    if ("childNodes" in node) {
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]);
    }
  }
}

function textContent(root: Html.Node, exclude = false) {
  const parts: string[] = [];
  for (const node of descendants(root, exclude)) {
    if ("value" in node && node.nodeName === "#text") parts.push(node.value);
  }
  return parts.join("");
}

function findElement(root: Html.Node, tags: Set<string>, exclude = false) {
  for (const node of descendants(root, exclude)) {
    if ("tagName" in node && tags.has(node.tagName)) return node;
  }
}

function parseHtml(bytes: Uint8Array) {
  const html = Buffer.from(bytes).toString("utf8");
  const document = parse(html, { scriptingEnabled: false });
  const body = findElement(document, new Set(["body"])) ?? document;
  const main = findElement(body, new Set(["main", "article"]));
  const bodyText = normalizeInline(textContent(body));
  const hasChallengeMarker = /_Incapsula_Resource|SWUDNSAI=|<meta[^>]+robots[^>]+noindex[^>]+nofollow/i.test(html);
  const challengeText = /access denied|request unsuccessful|verify you are human|incapsula incident|unusual traffic|security check|blocked by/i.test(bodyText);
  const hasSubstantialPage = (main ? normalizeInline(textContent(main)).length : 0) >= 200 || bodyText.length >= 1000;
  if ((hasChallengeMarker && !hasSubstantialPage) ||
      (challengeText && (hasChallengeMarker || !hasSubstantialPage))) {
    throw new KnowledgeSourcePolicyError("SOURCE_FETCH_FAILED", "The source returned an access-control page rather than its published content.");
  }
  const heading = findElement(body, new Set(["h1"]), true);
  const fallback = findElement(document, new Set(["title"]), true);
  const title = (heading ? textContent(heading, true).trim() : "") || (fallback ? textContent(fallback, true).trim() : "");
  const root = findElement(body, new Set(["main", "article"]), true) ?? body;
  const blocks: string[] = [];
  let extractedCharacters = 0;
  for (const node of descendants(root, true)) {
    if (node === root || !("tagName" in node) || !blockTags.has(node.tagName)) continue;
    const value = normalizeInline(textContent(node, true));
    if (!value) continue;
    extractedCharacters += value.length;
    if (extractedCharacters > 10_000_000) {
      throw new KnowledgeSourcePolicyError("SOURCE_DOCUMENT_EMPTY", "HTML extraction exceeded the text limit.");
    }
    blocks.push(/^h[1-6]$/.test(node.tagName) ? `# ${value}` : value);
  }
  return { content: blocks.join("\n\n"), title: title || null };
}

async function parsePdf(bytes: Uint8Array) {
  const parser = new PDFParse({ data: Buffer.from(bytes) });
  try {
    const result = await parser.getText();
    return { content: result.text, title: null };
  } catch (error) {
    throw new KnowledgeSourcePolicyError(
      "SOURCE_DOCUMENT_EMPTY",
      "The PDF source could not be parsed safely.",
      { cause: error },
    );
  } finally {
    await parser.destroy();
  }
}

function normalizeText(value: string) {
  return value
    .normalize("NFKC")
    .split("")
    .filter((character) => {
      const code = character.charCodeAt(0);
      return code === 9 || code === 10 || code === 13 || code >= 32;
    })
    .join("")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function normalizeInline(value: string) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim();
}

function fallbackTitle(value: string) {
  const url = new URL(value);
  const segment = url.pathname.split("/").filter(Boolean).at(-1);
  return segment ? segment.replace(/[-_]+/g, " ") : url.hostname;
}
