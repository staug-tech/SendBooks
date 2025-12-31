// download.js

async function init() {
    const status = document.getElementById('status');
    const filenameSpan = document.getElementById('filename');

    try {
        status.textContent = "Step 1: Reading book data from storage...";
        const data = await chrome.storage.local.get('pendingUpload');

        if (!data || !data.pendingUpload) {
            throw new Error("No pending book found in storage. Please try again.");
        }

        const { title, epubData } = data.pendingUpload;

        status.textContent = "Step 2: Preparing file for download...";

        // Strict v75 Sanitization
        let filename = title.replace(/[^a-zA-Z0-9\-\.]/g, '_').replace(/__+/g, '_');
        if (filename.length > 100) filename = filename.substring(0, 100);
        if (!filename.endsWith('.epub')) filename += '.epub';

        filenameSpan.textContent = filename;

        if (!epubData) throw new Error("Ready data is missing from storage.");

        // Convert to Blob (Best for infinite size and Mac naming)
        status.textContent = "Step 3: Triggering download gesture...";
        const blob = base64ToBlob(epubData, 'application/epub+zip');
        const url = URL.createObjectURL(blob);

        // v0.94 Strategy: Real Link Click (The most reliable Mac naming signal)
        document.title = filename; // Helps some browser versions name the file
        const a = document.createElement('a');
        a.href = url;
        a.download = filename; // Primary naming attribute
        a.style.display = 'none';
        document.body.appendChild(a);

        // Simulate a real user click
        const clickEvent = new MouseEvent('click', {
            view: window,
            bubbles: true,
            cancelable: true
        });
        a.dispatchEvent(clickEvent);

        // Final Status
        status.textContent = "Step 4: Book saved! Redirecting shortly...";

        // Redirect after delay - Wait longer for system dialogs
        setTimeout(() => {
            window.location.href = "https://play.google.com/books/uploads";
        }, 7000);

        // Fallback: If no download started, try background trigger
        setTimeout(() => {
            document.body.removeChild(a);
        }, 1000);

    } catch (e) {
        console.error("Preparation failed:", e);
        status.innerHTML = `<span style="color:red">Error: ${e.message}</span><br>Please try reloading the article and sending again.`;
    }
}

function fallbackDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
}

function base64ToBlob(dataURI, mimeType) {
    let base64 = dataURI;
    if (dataURI && dataURI.includes(',')) {
        base64 = dataURI.split(',')[1];
    }
    const byteCharacters = atob(base64);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
        byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    return new Blob([byteArray], { type: mimeType });
}

init();

