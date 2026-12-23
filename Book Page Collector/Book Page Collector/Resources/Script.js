function show(enabled) {
    document.querySelector("#state").textContent = enabled ?
        "Book Page Collector is enabled in Safari." : "Enable Book Page Collector in Safari Settings → Extensions.";
}

document.querySelector("button").addEventListener("click", () => {
    webkit.messageHandlers.controller.postMessage("open-preferences");
});
