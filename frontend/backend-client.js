// Optional bridge: the page continues to work from file://, and persists messages
// when it is served by the Node backend.
const sendControl = document.getElementById("sendBtn");
if (sendControl) {
  sendControl.addEventListener("click", () => {
    const message = document.getElementById("messageInput")?.value?.trim();
    if (!message) return;
    fetch("/api/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message, corrupt: Boolean(document.getElementById("corruptCheck")?.checked) })
    }).catch(() => {});
  }, true);
}
