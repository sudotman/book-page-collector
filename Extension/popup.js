const form = document.querySelector("#settings");
const fields = document.querySelector("#options");
const start = document.querySelector("#start");
const stop = document.querySelector("#stop");
const retry = document.querySelector("#retry");
const captured = document.querySelector("#captured");
const archives = document.querySelector("#archives");
const batch = document.querySelector("#batch");
const statusLine = document.querySelector("#status");
const folder = document.querySelector("#folder");
const latest = document.querySelector("#latest");

let tabId;
let state;
let busy = false;

async function messageReader(type, settings) {
  const [reply] = await browser.scripting.executeScript({
    target: { tabId },
    world: "ISOLATED",
    func: (type, settings) => globalThis.bookPageCollector?.command(type, settings),
    args: [type, settings ?? null]
  });
  return readerResult(reply);
}

function readerResult(reply) {
  if (reply?.error) throw new Error(reply.error.message || String(reply.error));
  if (!reply?.result) throw new Error("The reader script did not respond on this tab.");
  return reply.result;
}

function showText(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function render() {
  showText(captured, String(state?.captured ?? 0));
  showText(archives, String(state?.archives ?? 0));
  const selectedSize = form.elements.batchSize.valueAsNumber;
  batch.max = state?.active || state?.needsSave ? state.batchSize : (selectedSize > 0 ? selectedSize : 20);
  batch.value = state?.pending ?? 0;

  showText(statusLine, state?.message || (state ?
    (state.ready ? "Start on the first page you want to save." : "No book page images found in this tab yet.") :
    "Checking the active tab…"));
  showText(folder, state?.folder ?? "");
  showText(latest, state?.lastZip ?? "");
  folder.hidden = !state?.folder;
  latest.hidden = !state?.lastZip;

  form.hidden = !!(state?.active || state?.needsSave);
  fields.disabled = !state?.ready || busy;
  start.disabled = fields.disabled;
  retry.hidden = !state?.needsSave || !!state?.active;
  retry.disabled = busy;
  stop.hidden = !state?.active;
  stop.disabled = busy || !!state?.stopped;
}

async function dispatch(type, settings) {
  busy = true;
  render();
  try {
    state = await messageReader(type, settings);
  } catch {
    state = { message: "The reader tab changed. Reopen Book Page Collector on the reader." };
  } finally {
    busy = false;
    render();
  }
}

async function poll() {
  if (!busy) {
    try {
      const update = await messageReader("collector-status");
      if (!busy) state = update;
    } catch {
      if (!busy) state = { message: "The reader tab changed. Reopen Book Page Collector on the reader." };
    }
    render();
  }
  setTimeout(poll, 600);
}

async function initialize() {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    tabId = tab?.id;
    if (tabId == null) throw new Error("Safari did not return an active tab.");
    const [reply] = await browser.scripting.executeScript({
      target: { tabId },
      world: "ISOLATED",
      files: ["collector.js"]
    });
    state = readerResult(reply);
    render();
    setTimeout(poll, 600);
  } catch (error) {
    state = { message: `Could not connect to the active tab. ${error.message}` };
    render();
  }
}

form.addEventListener("input", render);
form.addEventListener("submit", event => {
  event.preventDefault();
  const data = new FormData(form);
  void dispatch("collector-start", {
    start: Number(data.get("start")),
    batchSize: Number(data.get("batchSize")),
    pagesPerSpread: Number(data.get("pagesPerSpread")),
    order: data.get("order")
  });
});
stop.addEventListener("click", () => void dispatch("collector-stop"));
retry.addEventListener("click", () => void dispatch("collector-save"));
void initialize();
