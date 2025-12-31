/**
 * Popup Logic
 * Injects scripts into the active tab to process content.
 */

document.getElementById('send-page-btn').addEventListener('click', async () => {
    const btn = document.getElementById('send-page-btn');
    const msg = document.getElementById('msg');

    btn.disabled = true;
    btn.textContent = "Processing...";
    msg.textContent = "Analyzing page...";

    try {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

        if (!tab) {
            msg.textContent = "Error: No active tab.";
            return;
        }

        // Prevent running on restricted pages
        if (tab.url.startsWith("chrome://") || tab.url.startsWith("edge://")) {
            msg.textContent = "Cannot run on browser system pages.";
            setTimeout(() => window.close(), 2000);
            return;
        }

        // Inject Dependencies & Parser
        // We do this sequentially to ensure order
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: [
                'lib/Readability.js',
                'lib/jszip.min.js',
                'lib/epub-generator.js',
                'content-scripts/page-parser.js'
            ]
        });

        msg.textContent = "Conversion started!";
        setTimeout(() => window.close(), 1000);

    } catch (err) {
        console.error(err);
        msg.textContent = "Error: " + err.message;
        btn.disabled = false;
        btn.textContent = "Try Again";
    }
});
