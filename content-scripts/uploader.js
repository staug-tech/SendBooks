/**
 * Uploader Content Script
 * Runs on https://play.google.com/books/uploads
 */

checkPendingUpload();

async function checkPendingUpload() {
    const data = await chrome.storage.local.get('pendingUpload');

    // Only show if recent (within 10 minutes)
    if (data.pendingUpload && (Date.now() - data.pendingUpload.timestamp < 600000)) {
        console.log("Found pending upload job:", data.pendingUpload.title);

        // Remove from storage to prevent re-runs
        await chrome.storage.local.remove('pendingUpload');

        // Show instruction banner
        showHelperUI(data.pendingUpload.title);

        // Auto-click check
        const uploadBtn = findUploadButton();
        if (uploadBtn) {
            setTimeout(() => uploadBtn.click(), 1000);
        }
    }
}

function findUploadButton() {
    // Try multiple selectors
    const exact = document.querySelector('div[role="button"][data-id="upload-files"]');
    if (exact) return exact;

    // Text search in all buttons
    const allButtons = Array.from(document.querySelectorAll('div[role="button"], button'));
    return allButtons.find(el => el.innerText && (el.innerText.includes('Upload files') || el.innerText === 'Upload'));
}

function showHelperUI(title) {
    let cleanTitle = title.replace(/[^a-z0-9]/gi, '_');
    if (!cleanTitle || cleanTitle.length === 0) cleanTitle = "My_Book";
    const filename = cleanTitle.substring(0, 50) + ".epub";

    const banner = document.createElement('div');
    banner.style.cssText = `
        position: fixed;
        top: 20px;
        left: 50%;
        transform: translateX(-50%);
        background-color: #1a73e8;
        color: white;
        padding: 20px 40px;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(0,0,0,0.3);
        z-index: 10000;
        text-align: center;
        font-family: 'Google Sans', sans-serif;
        font-size: 16px;
        min-width: 300px;
    `;

    // Close button (X)
    const closeX = document.createElement('div');
    closeX.innerHTML = '&#10005;'; // X symbol
    closeX.style.cssText = `
        position: absolute;
        top: 10px;
        right: 10px;
        cursor: pointer;
        font-size: 14px;
        opacity: 0.7;
        padding: 5px;
    `;
    closeX.title = "Dismiss";
    closeX.onclick = () => banner.remove();
    banner.appendChild(closeX);

    // We removed images from the EPUB generator for now, so filename should be safe.
    banner.innerHTML += `
        <h2 style="margin:0 0 10px 0;font-size:20px;">Book Ready!</h2>
        <p style="margin:0;">The file <strong>${filename}</strong> is saved.</p>
        <p style="margin:10px 0 0 0; font-size:14px; opacity:0.9;">
            <strong>DRAG</strong> it from your downloads bar ⬇️ into the "Upload files" box.
        </p>
        <button id="helper-upload-btn" style="
            margin-top: 15px;
            background: rgba(255,255,255,0.9);
            border: none;
            color: #1a73e8;
            padding: 10px 20px;
            border-radius: 4px;
            cursor: pointer;
            font-weight: bold;
        ">Upload Book 🚀</button>
        <div id="debug-msg" style="margin-top:10px;font-size:12px;opacity:0.8;"></div>
        <div style="margin-top:20px; border-top:1px solid rgba(255,255,255,0.2); padding-top:10px;">
            <a href="https://buymeacoffee.com/stat" target="_blank" style="
                color: white;
                text-decoration: none;
                font-size: 11px;
                opacity: 0.9;
                display: inline-flex;
                align-items: center;
            ">
                <img src="https://cdn.buymeacoffee.com/buttons/bmc-new-btn-logo.svg" style="height:12px; margin-right:5px;">
                Support this project? Buy me a coffee ☕
            </a>
        </div>
    `;

    document.body.appendChild(banner);

    document.getElementById('helper-upload-btn').onclick = () => {
        const btn = document.getElementById('helper-upload-btn');
        const debug = document.getElementById('debug-msg');
        btn.textContent = "Looking for button...";
        btn.disabled = true;

        // Manual search loop
        let attempts = 0;
        const clicker = setInterval(() => {
            attempts++;
            const uploadBtn = findUploadButton();

            if (uploadBtn) {
                clearInterval(clicker);
                debug.textContent = "Found it! Clicking...";
                uploadBtn.click();
                // Close banner after success
                setTimeout(() => banner.remove(), 2000);
            } else if (attempts > 30) {
                clearInterval(clicker);
                btn.textContent = "Retry Finding Button";
                btn.disabled = false;
                debug.textContent = "Button not found. Please click 'Upload files' manually (it might be hidden).";
            } else {
                debug.textContent = `Searching... (${attempts})`;
            }
        }, 500);
    };
}
