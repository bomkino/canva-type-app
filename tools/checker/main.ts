import {
  defaults,
  inspect,
  pageRange,
  ruleNames,
  reportText,
  type Page,
  type Finding,
} from "../../src/engine/preflight";
import { readPdf } from "./pdf";
import { readSlides } from "./pptx";
import { demoPdf } from "./demo";

type Deck = { pages: Page[]; close: () => void; preview?: (n: number) => Promise<HTMLCanvasElement> };
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
const button = (id: string) => $<HTMLButtonElement>(id);
const write = (id: string, value: string) => {
  $(id).textContent = value;
};
const filter = $<HTMLSelectElement>("filter");
const listSize = 8;
let deck: Deck | undefined;
let report: Finding[] = [],
  shown: Finding[] = [];
let current: Finding | undefined;
let number = 1,
  offset = 0,
  version = 0;
let name = "",
  loading = false;
let preferences = { ...defaults, minimum: 10 };
const reviewed = new Set<Finding>();

function showView(view: string) {
  for (const key of ["busy", "project", "welcome"]) $(key).hidden = key !== view;
}

function progress(n: number, total: number) {
  write("progress", "Checking " + n + " of " + total + " pages");
  $<HTMLProgressElement>("bar").value = n / total;
}

async function openFile(file?: File) {
  if (loading) return;
  loading = true;
  $("notice").hidden = true;
  showView("busy");
  write("progress", "Opening file…");
  $("bar").removeAttribute("value");
  version++;
  deck?.close();
  deck = undefined;
  $("stage").replaceChildren();
  $("list").replaceChildren();
  current = undefined;
  report = [];
  shown = [];
  reviewed.clear();
  try {
    if (file && file.size > 150 * 1024 * 1024) throw Error("File exceeds 150 MB. Export a smaller deck.");
    name = file?.name ?? "Field notes.pdf";
    if (!/\.(pdf|pptx)$/i.test(name)) throw Error("Choose a PDF or PPTX file.");
    const bytes = file ? new Uint8Array(await file.arrayBuffer()) : demoPdf();
    deck = /\.pdf$/i.test(name) ? await readPdf(bytes, progress) : readSlides(bytes);
    write("filename", name);
    write("total", "/ " + deck.pages.length);
    input("page").max = String(deck.pages.length);
    $("pdfOnly").hidden = !deck.preview;
    write(
      "limits",
      deck.preview
        ? "PDF · Text and link checks only. Positions and sizes are approximate. Outlined text and image text aren’t searchable. Repeated pages share text in the same order. Artwork can differ."
        : "PPTX · Text view in slide order, including speaker notes. Size checks use explicit run sizes. Layout, masters, charts and image text aren’t checked.",
    );
    showView("project");
    recheck();
  } catch (e) {
    const error = (e as Error).message;
    write(
      "notice",
      /^(?:Reader unavailable|Choose |The limit|File exceeds|Too much|Missing |Unsupported |Unreadable )/.test(error)
        ? error
        : "Couldn’t open this file. Try a fresh PDF or PPTX without a password.",
    );
    $("notice").hidden = false;
    showView("welcome");
  } finally {
    loading = false;
  }
}

function recheck() {
  if (!deck) return;
  reviewed.clear();
  input("include").checked = false;
  report = inspect(deck.pages, preferences);
  const counts = new Map<string, number>();
  for (const f of report) counts.set(f.rule, (counts.get(f.rule) ?? 0) + 1);
  filter.replaceChildren(new Option("All findings (" + report.length + ")", ""));
  for (const [key, n] of counts) filter.add(new Option(ruleNames[key as keyof typeof ruleNames] + " (" + n + ")", key));
  refresh(0);
}

function refresh(index: number) {
  if (!deck) return;
  shown = report.filter(
    (f) => (!filter.value || f.rule === filter.value) && (input("include").checked || !reviewed.has(f)),
  );
  input("page-list").value = pageRange(shown.map((f) => f.page));
  $("send").hidden = !shown.length;
  const flagged = new Set(report.map((f) => f.page)).size;
  write(
    "stats",
    deck.pages.length +
      " pages · " +
      flagged +
      " flagged · " +
      (report.length - reviewed.size) +
      " open · " +
      reviewed.size +
      " reviewed",
  );
  const target = shown[Math.min(index, shown.length - 1)];
  offset = Math.max(0, Math.floor(shown.indexOf(target) / listSize) * listSize);
  select(target, target?.page ?? 1);
}

function drawList() {
  const list = $("list");
  list.replaceChildren();
  if (!shown.length) {
    const empty = document.createElement("p");
    empty.className = "empty";
    empty.textContent = report.length
      ? "No open findings in this view."
      : "No findings under these checks. Review artwork separately.";
    list.append(empty);
  }
  for (const f of shown.slice(offset, offset + listSize)) {
    const b = document.createElement("button");
    b.className = "finding";
    b.setAttribute("aria-current", String(f === current));
    const label = document.createElement("span");
    label.className = "kicker";
    label.textContent = "Page " + f.page + (reviewed.has(f) ? " · reviewed" : "");
    const detail = document.createElement("span");
    detail.className = "excerpt";
    detail.textContent = f.quote ?? f.detail;
    b.append(label, document.createTextNode(ruleNames[f.rule]), detail);
    b.onclick = () => select(f, f.page);
    list.append(b);
  }
  $("paging").hidden = shown.length <= listSize;
  button("prevList").disabled = !offset;
  button("nextList").disabled = offset + listSize >= shown.length;
  write("part", offset + 1 + "–" + Math.min(shown.length, offset + listSize) + " / " + shown.length);
}
function select(f: Finding | undefined, n: number) {
  if (!deck) return;
  current = f;
  number = n;
  const i = f ? shown.indexOf(f) : -1;
  if (i >= 0) offset = Math.floor(i / listSize) * listSize;
  drawList();
  const active = $("list").querySelector<HTMLButtonElement>("[aria-current=true]");
  if (active) {
    const list = $("list");
    const top = active.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (top < 0 || top + active.offsetHeight > list.clientHeight) list.scrollTop += top;
  }
  input("page").value = String(n);
  button("prev").disabled = n <= 1;
  button("next").disabled = n >= deck.pages.length;
  button("nextIssue").disabled = !shown.length;
  $("done").hidden = !f;
  write("title", f ? ruleNames[f.rule] : "Page " + n);
  write("description", f ? [f.detail, f.quote].filter(Boolean).join(" · ") : "No finding selected.");
  write("done", f && reviewed.has(f) ? "Reopen" : "Mark reviewed");
  void renderPage(deck, n, f, ++version);
}

async function renderPage(doc: Deck, n: number, f: Finding | undefined, request: number) {
  const stage = $("stage"),
    p = doc.pages[n - 1];
  const box = f ? p.boxes.find((b) => b.key === f.key) : undefined;
  stage.replaceChildren();
  if (doc.preview) {
    try {
      const canvas = await doc.preview(n);
      if (request !== version) return;
      canvas.setAttribute("aria-label", "Page " + n);
      const wrap = document.createElement("div");
      wrap.className = "sheetview";
      wrap.style.width = "min(100%, " + (60 * canvas.width) / canvas.height + "vh)";
      wrap.append(canvas);
      if (box?.rect && p.width && p.height) {
        const r = box.rect;
        const pin = document.createElement("span");
        pin.className = "pin";
        pin.style.left = (100 * r.left) / p.width + "%";
        pin.style.top = (100 * r.top) / p.height + "%";
        pin.style.width = (100 * r.width) / p.width + "%";
        pin.style.height = (100 * r.height) / p.height + "%";
        wrap.append(pin);
      }
      stage.append(wrap);
      return;
    } catch {
      if (request !== version) return;
    }
  }
  const outline = document.createElement("div");
  outline.className = "outline";
  const title = document.createElement("strong");
  title.textContent = doc.preview ? "Preview unavailable · extracted text" : "Slide " + n + " · extracted text";
  outline.append(title);
  for (const b of p.boxes) {
    const el = document.createElement("p");
    el.textContent = (b.note ? "Speaker notes\n" : "") + (b.text || b.key + " · link");
    if (b === box) el.className = "active";
    outline.append(el);
  }
  stage.append(outline);
  const active = outline.querySelector(".active");
  if (active) outline.scrollTop = active.getBoundingClientRect().top - outline.getBoundingClientRect().top - 35;
}

function navigate(n: number) {
  if (!deck) return;
  if (!Number.isInteger(n) || n < 1 || n > deck.pages.length) {
    input("page").value = String(number);
    return;
  }
  select(
    shown.find((f) => f.page === n),
    n,
  );
}
button("done").onclick = () => {
  if (!current) return;
  const index = shown.indexOf(current);
  if (reviewed.has(current)) reviewed.delete(current);
  else reviewed.add(current);
  refresh(index);
};
button("nextIssue").onclick = () => {
  const next = shown[(current ? shown.indexOf(current) + 1 : 0) % shown.length];
  if (next) select(next, next.page);
};
for (const d of [-1, 1]) {
  const id = d === 1 ? "next" : "prev";
  button(id).onclick = () => navigate(number + d);
  button(id + "List").onclick = () => {
    offset += listSize * d;
    drawList();
    $("list").scrollTop = 0;
  };
}
input("page").onchange = () => navigate(input("page").valueAsNumber);
filter.onchange = input("include").onchange = () => refresh(0);
button("copy").onclick = async () => {
  const list = input("page-list");
  list.select();
  try {
    await navigator.clipboard.writeText(list.value);
    write("copy", "Copied");
  } catch {
    write("copy", "Ctrl / ⌘ C");
  }
  setTimeout(() => write("copy", "Copy"), 2200);
};
button("save").onclick = () => {
  const lines = report.map((f) => (reviewed.has(f) ? "[Reviewed] " : "[Open] ") + reportText([f]));
  const body = [
    name,
    "Open pages · " + (pageRange(report.filter((f) => !reviewed.has(f)).map((f) => f.page)) || "none"),
    $("stats").textContent,
    $("limits").textContent,
    "",
    ...lines,
  ].join("\n");
  const a = document.createElement("a");
  const url = URL.createObjectURL(new Blob([body], { type: "text/plain;charset=utf-8" }));
  a.href = url;
  a.download = name.replace(/\.[^.]+$/, "") + "-check.txt";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 3000);
};
const options = $<HTMLDialogElement>("options");
button("settings").onclick = () => options.showModal();
button("cancel").onclick = () => {
  options.close();
};
$("rules").onsubmit = (e) => {
  e.preventDefault();
  const data = new FormData($<HTMLFormElement>("rules"));
  preferences = {
    ...defaults,
    minimum: Number(data.get("minimum")),
    margin: Number(data.get("margin")),
    watch: String(data.get("watch")),
  };
  options.close();
  recheck();
};
options.onclose = () => {
  for (const k of ["minimum", "margin", "watch"] as const) {
    const el = $<HTMLFormElement>("rules").elements.namedItem(k) as HTMLInputElement;
    el.value = String(preferences[k]);
  }
};
button("about").onclick = () => $<HTMLDialogElement>("credits").showModal();
button("close").onclick = () => $<HTMLDialogElement>("credits").close();
button("choose").onclick = button("replace").onclick = () => input("file").click();
input("file").onchange = () => {
  const file = input("file").files?.[0];
  if (file) void openFile(file);
  input("file").value = "";
};
button("demo").onclick = () => void openFile();
document.ondragover = (e) => {
  e.preventDefault();
  document.body.classList.add("drag");
};
document.ondragleave = () => document.body.classList.remove("drag");
document.ondrop = (e) => {
  e.preventDefault();
  document.body.classList.remove("drag");
  const file = e.dataTransfer?.files[0];
  if (file && !document.querySelector("dialog[open]")) void openFile(file);
};
document.onkeydown = (e) => {
  if (
    !deck ||
    document.querySelector("dialog[open]") ||
    e.altKey ||
    e.ctrlKey ||
    e.metaKey ||
    e.target instanceof HTMLInputElement ||
    e.target instanceof HTMLSelectElement
  )
    return;
  if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
    e.preventDefault();
    navigate(number + (e.key === "ArrowLeft" ? -1 : 1));
  }
};
