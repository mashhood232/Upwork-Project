document
  .getElementById("extractBtn")
  .addEventListener("click", async () => {

    const [tab] = await chrome.tabs.query({
      active: true,
      currentWindow: true
    });

    chrome.tabs.sendMessage(
      tab.id,
      { action: "extractData" },
      (response) => {

        document.getElementById("output").innerText =
          JSON.stringify(response, null, 2);
      }
    );
});