import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";

const codeBlocks = document.querySelectorAll("pre > code.language-mermaid");

if (codeBlocks.length > 0) {
  for (const code of codeBlocks) {
    const pre = code.parentElement;
    const container = document.createElement("div");

    container.className = "mermaid";
    container.textContent = code.textContent.trim();

    pre.replaceWith(container);
  }

  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
  });

  await mermaid.run({
    querySelector: ".mermaid",
  });
}
