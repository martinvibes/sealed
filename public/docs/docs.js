// The docs page: a copy button on every code block, and a mark on the section being read.
async function copy(button, text) {
  button.textContent = await navigator.clipboard.writeText(text).then(() => "Copied", () => "Not copied");
  setTimeout(() => (button.textContent = "Copy"), 1600);
}
for (const button of document.querySelectorAll("[data-copy]")) button.addEventListener("click", () => copy(button, button.dataset.copy));
for (const block of document.querySelectorAll("pre")) {
  const button = Object.assign(document.createElement("button"), { type: "button", className: "link copy", textContent: "Copy" });
  button.addEventListener("click", () => copy(button, block.querySelector("code").textContent));
  const box = Object.assign(document.createElement("div"), { className: "block" });
  block.replaceWith(box);
  box.append(block, button);
}

const links = new Map([...document.querySelectorAll(".contents a")].map((link) => [link.hash.slice(1), link]));
const sections = [...document.querySelectorAll("main section[id]")];
function mark() {
  const atEnd = innerHeight + scrollY >= document.querySelector("footer").offsetTop;
  const now = atEnd ? sections.at(-1) : sections.findLast((section) => section.getBoundingClientRect().top < 160);
  for (const [id, link] of links) id === now?.id ? link.setAttribute("aria-current", "true") : link.removeAttribute("aria-current");
}
addEventListener("scroll", mark, { passive: true });
mark();
