browser.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.type !== "collector-disk" || !sender.tab || sender.frameId !== 0) return;

  browser.runtime.sendNativeMessage("com.satyamkashyap.BookPageCollector", message.request).then(
    result => respond(result ?? { error: "The Mac extension returned no response." }),
    error => respond({ error: error.message })
  );
  return true;
});
