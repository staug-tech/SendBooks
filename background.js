/**
 * Background Service Worker
 */

// Memory-cached filename for instant response (Catch-all for macOS)
let latestFilename = "";

// Deterministic Filename Interceptor (The Global Catch-All for macOS)
if (typeof chrome !== 'undefined' && chrome.downloads && chrome.downloads.onDeterminingFilename) {
    chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
        // Intercept ANY download from this extension
        if (item.byExtensionId === chrome.runtime.id) {
            if (latestFilename) {
                console.log("BG Interceptor: Catch-all forcing name", latestFilename);
                suggest({ filename: latestFilename, conflictAction: 'uniquify' });
                return;
            }
            suggest();
        }
    });
}

function sanitizeFilename(title) {
    // Aggressive sanitization (alphanumeric, hyphen, underscore, dot only)
    let filename = title.replace(/[^a-zA-Z0-9\-\.]/g, '_').replace(/__+/g, '_');
    if (filename.length > 80) filename = filename.substring(0, 80);
    if (!filename.endsWith('.epub')) filename += '.epub';
    return filename;
}

// Listener for messages from content scripts
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "UPLOAD_READY") {
        console.log("BG: UPLOAD_READY signal received.");

        // Cache the filename in memory BEFORE opening the tab
        chrome.storage.local.get('pendingUpload', (data) => {
            if (data.pendingUpload && data.pendingUpload.title) {
                latestFilename = sanitizeFilename(data.pendingUpload.title);
                console.log("BG: Cached filename for interceptor:", latestFilename);
            }
            chrome.tabs.create({ url: "download.html" });
        });

        sendResponse({ success: true });
        return true;
    } else if (request.action === "TRIGGER_DOWNLOAD") {
        // RECEIVED FROM TAB: url (blob:), title
        const { url, title } = request.data;
        const filename = sanitizeFilename(title);

        console.log("BG: Triggering background download for:", filename);

        // Set latestFilename for the interceptor
        latestFilename = filename;

        // Trigger the download from the background context
        chrome.downloads.download({
            url: url,
            filename: filename, // This filename is often ignored by macOS, hence the interceptor
            conflictAction: 'uniquify',
            saveAs: true
        }, (id) => {
            if (chrome.runtime.lastError) {
                console.error("BG Download Failed:", chrome.runtime.lastError.message);
                sendResponse({ success: false, error: chrome.runtime.lastError.message });
            } else {
                sendResponse({ success: true, downloadId: id });
            }
        });
        return true; // Keep channel open for async response
    } else if (request.action === "PROCESS_CONTENT") {
        // Legacy/Fallback for other contexts
        handleContentProcessing(request.data);
        sendResponse({ success: true });
    } else if (request.action === "DOWNLOAD_EPUB") {
        downloadEpub(request.data, sendResponse);
        return true;
    } else if (request.action === "FETCH_IMAGE") {
        fetchImage(request.data.url).then(sendResponse);
        return true;
    }
});

async function handleContentProcessing(data) {
    try {
        const { title, epubBase64 } = data;
        await chrome.storage.local.set({
            'pendingUpload': {
                title: title,
                epubData: epubBase64,
                timestamp: Date.now()
            }
        });
        await chrome.tabs.create({ url: "download.html" });
    } catch (e) {
        console.error("BG: Processing failed", e);
    }
}

async function fetchImage(url) {
    // console.log("BG: Fetching Image", url);
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000); // Increased to 15s

    try {
        const response = await fetch(url, {
            signal: controller.signal,
            credentials: 'omit', // Standard for cross-origin image fetching in MV3
            cache: 'no-cache'
        });
        clearTimeout(timeoutId);

        if (!response.ok) {
            console.warn(`BG: Fetch status ${response.status} for ${url}`);
            return { success: false, error: `Status ${response.status}` };
        }

        const blob = await response.blob();

        // Convert to Base64
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                resolve({
                    success: true,
                    base64: reader.result,
                    type: blob.type
                });
            };
            reader.onerror = () => {
                console.error("BG: Reader Failed for", url);
                resolve({ success: false, error: "Failed to read blob" });
            };
            reader.readAsDataURL(blob);
        });

    } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') {
            console.warn("BG: Fetch Timeout (15s) for", url);
            return { success: false, error: "Timeout" };
        }
        // Silence noise for common network failures
        if (e.message.includes('Failed to fetch') || e.message.includes('Load failed')) {
            // console.warn("BG: Network restricted access to", url);
            return { success: false, error: "Network Error" };
        }
        console.error("BG: Fetch unexpected error", e.name, e.message, url);
        return { success: false, error: e.message || e.toString() };
    }
}


