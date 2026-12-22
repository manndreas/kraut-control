/**
 * Re-export shared XSS-safe Markdown renderer for Field Guide consumers and tests.
 */

export {
  renderSafeInlineMarkdownHtml,
  renderSafeMarkdownHtml,
} from "../../markdown.ts";
