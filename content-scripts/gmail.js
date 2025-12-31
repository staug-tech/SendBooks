/**
 * Gmail Content Script
 */

// Wait for Gmail to load
const checkGmailLoad = setInterval(() => {
    if (document.querySelector('div[role="main"]')) {
        clearInterval(checkGmailLoad);
        initGmailIntegration();
    }
}, 1000);

function initGmailIntegration() {
    console.log("Send to Play Books: Gmail detected");

    // Observer to detect when an email is opened
    // Gmail uses hash changes often, but also dynamic DOM updates.
    // A simple robust way is to observe the main container for the presence of the subject line or email body.

    const observer = new MutationObserver((mutations) => {
        // Robust detection strategy
        if (document.getElementById('send-to-play-books-btn')) return;

        const emailBody = getEmailBody();
        const subjectElement = getSubjectElement();

        if (emailBody && subjectElement) {
            injectButton(subjectElement, emailBody);
        }
    });

    observer.observe(document.body, { childList: true, subtree: true });
}

function injectButton(subjectElement, emailBody) {
    // Inject button near the subject
    const btn = document.createElement('button');
    btn.id = 'send-to-play-books-btn';
    // Gmail-like styling
    btn.style.cssText = `
        background-color: #1a73e8;
        color: white;
        border: none;
        border-radius: 4px;
        padding: 6px 16px;
        margin-left: 10px;
        font-family: 'Google Sans',Roboto,RobotoDraft,Helvetica,Arial,sans-serif;
        font-weight: 500;
        font-size: 14px;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        height: 36px;
        z-index: 9999;
    `;
    btn.textContent = "Send to Play Books";

    // Attempt to use icon if available, else text only
    try {
        const iconUrl = chrome.runtime.getURL('icons/icon48.png');
        btn.innerHTML = `<span style="display:inline-flex; align-items:center; justify-content:center; width:24px; height:24px; background:white; border-radius:50%; margin-right:6px;"><img src="${iconUrl}" style="height:16px; width:16px;"></span> Send to Play Books`;
    } catch (e) {
        console.warn("Icon load failed", e);
    }

    // Find a good place to insert. The subject container usually works.
    subjectElement.parentElement.appendChild(btn);

    btn.onclick = async (e) => {
        e.preventDefault();
        e.stopPropagation();
        btn.disabled = true;
        btn.textContent = "Processing...";

        try {
            const scrapedContent = await scrapeGmailEmail();
            if (scrapedContent.error) {
                throw new Error(scrapedContent.error);
            }

            // 3. Generate EPUB (Client-Side)
            // restored in v45: Background script cannot generate EPUBs (no DOMParser/libs), so we do it here.
            const generator = new EpubGenerator();
            const epubBlob = await generator.generate(scrapedContent.title, scrapedContent.content, scrapedContent.author);

            // Convert Blob to Base64 and store in local storage, then notify background script
            const blobToBase64 = (blob) => new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result);
                reader.onerror = reject;
                reader.readAsDataURL(blob);
            });

            console.log("Gmail: Exporting EPUB via Storage...");
            const epubBase64 = await blobToBase64(epubBlob);

            // Save to storage first
            await chrome.storage.local.set({
                'pendingUpload': {
                    title: scrapedContent.title,
                    epubData: epubBase64,
                    timestamp: Date.now()
                }
            });

            // Notify background script
            chrome.runtime.sendMessage({ action: "UPLOAD_READY" });

            btn.textContent = "Opening Play Books...";
            // Button removal handled by page navigation or done timeout
        } catch (err) {
            console.error(err);
            btn.textContent = "Error";
            alert("Failed to process email: " + err.message);
        }
    };
}

function getEmailBody() {
    // 1. Standard (Expanded message)
    let body = document.querySelector('.a3s.aiL');
    if (body) return body;

    // 2. Standard (Collapsed/Any)
    // Note: This might pick up previous replies in a thread, so we try to be specific if possible
    body = document.querySelector('.a3s');
    if (body) return body;

    return null;
}

function getSubjectElement() {
    // 1. Legacy Standard
    let sub = document.querySelector('h2.hP');
    if (sub) return sub;

    // 2. Search by Title
    // Gmail Title format: "Subject - Tag - account@email.com - Gmail" or similar
    // We try to find an H2 that acts like a header.
    const candidates = document.querySelectorAll('h2');
    for (let h2 of candidates) {
        // Heuristic: Subject is usually the main heading
        if (h2.innerText.length > 0 && document.title.includes(h2.innerText)) {
            return h2;
        }
    }

    return null;
}

// ---------------------------------------------------------
// CORE SCRAPER: Target .a3s.aiL (Email Body) specifically
// ---------------------------------------------------------
async function scrapeGmailEmail() {
    try {
        // 1. Locate the Email Body
        // Gmail uses class ".a3s" or ".a3s.aiL" for the message content.
        const messageBodies = Array.from(document.querySelectorAll('.a3s.aiL'));

        if (messageBodies.length === 0) {
            // Fallback: Try role=main
            const main = document.querySelector('[role="main"]');
            if (!main) throw new Error("Could not find email content.");
            return parseContent(main, "Gmail Message");
        }

        // Capture all expanded message bodies (thread view)
        const combinedContainer = document.createElement('div');
        messageBodies.forEach(mb => {
            if (mb.offsetParent !== null) { // if visible
                const clone = mb.cloneNode(true);
                combinedContainer.appendChild(clone);
                combinedContainer.appendChild(document.createElement('hr'));
            }
        });

        if (combinedContainer.childNodes.length === 0) {
            throw new Error("No visible email content found.");
        }

        // 2. Extract Title & Author
        const subjectNode = document.querySelector('h2.hP');
        const title = subjectNode ? subjectNode.innerText.trim() : "Gmail Conversation";

        const fromNode = document.querySelector('span.gD');
        const author = fromNode ? fromNode.getAttribute('name') || fromNode.innerText.trim() : "Gmail";

        // 3. Clean Garbage & Fix Lazy Loading
        const trash = combinedContainer.querySelectorAll('[aria-hidden="true"], .bO, .J-J5-Ji, script, style');
        trash.forEach(el => el.remove());

        // FIX: Gmail Lazy Loading & Responsive Images (v59)
        // 1. Swap data-src/original-src to src
        // 2. Parse srcset to find the highest resolution image
        combinedContainer.querySelectorAll('img').forEach(img => {
            // A. Check for data-attributes (Lazy Loading)
            const realSrc = img.getAttribute('data-src') || img.getAttribute('original-src') || img.getAttribute('data-url');

            // B. Check for srcset (Responsive Images) - Pick largest
            let bestSrc = realSrc;
            const srcset = img.getAttribute('srcset');
            if (srcset) {
                try {
                    // Split "url 1x, url 2x" -> ["url 1x", "url 2x"]
                    const sources = srcset.split(',').map(s => s.trim().split(' ')[0]);
                    if (sources.length > 0) {
                        // Usually the last one is the largest/best
                        const lastSource = sources[sources.length - 1];
                        if (lastSource && lastSource.startsWith('http')) {
                            bestSrc = lastSource; // Prefer srcset over data-src often
                        }
                    }
                } catch (e) {
                    console.warn("Failed to parse srcset", e);
                }
            }

            if (bestSrc) {
                img.setAttribute('src', bestSrc);
            }

            // Fix Protocol-relative URLs
            const src = img.getAttribute('src');
            if (src && src.startsWith('//')) {
                img.setAttribute('src', 'https:' + src);
            }
        });

        // 4. Parse with Readability
        const parser = new DOMParser();
        const tempDoc = parser.parseFromString(combinedContainer.innerHTML, 'text/html');

        // Proxy URL Fix (Optional, Readability handles some)
        tempDoc.querySelectorAll('a').forEach(a => {
            if (a.getAttribute('href') && !a.getAttribute('href').startsWith('http')) {
                a.setAttribute('href', new URL(a.getAttribute('href'), window.location.href).href);
            }
        });

        const reader = new Readability(tempDoc);
        const article = reader.parse();

        if (!article) throw new Error("Readability failed to parse email.");

        // HYBRID FALLBACK STRATEGY (v60)
        // 1. Image Retention: If Readability strips significant images (>50% lost).
        // 2. Text Retention: If Readability strips significant text (>60% lost), it likely gutted the main copy.
        const sourceImgCount = combinedContainer.querySelectorAll('img').length;
        const outImgCount = new DOMParser().parseFromString(article.content, 'text/html').querySelectorAll('img').length;
        const sourceTextLen = combinedContainer.innerText.length;
        const outTextLen = article.textContent.length;

        const imgRatio = sourceImgCount > 0 ? (outImgCount / sourceImgCount) : 1;
        const textRatio = sourceTextLen > 100 ? (outTextLen / sourceTextLen) : 1; // Ignore very short emails

        console.log(`Retention Stats - Images: ${outImgCount}/${sourceImgCount} (${(imgRatio * 100).toFixed(0)}%), Text: ${outTextLen}/${sourceTextLen} (${(textRatio * 100).toFixed(0)}%)`);

        let finalContent;
        let finalTitle = title; // Default to original title

        // Condition A: Severe Image Loss (and it wasn't a text-only email)
        const lostImages = (sourceImgCount > 2 && imgRatio < 0.5);

        // Condition B: Severe Text Loss (kept header/footer but lost body)
        // e.g. Transactional emails often get stripped to just "My Account" and "Copyright"
        const lostText = (sourceTextLen > 200 && textRatio < 0.4); // Changed to 0.4 as per instruction

        if ((sourceImgCount > 0 && outImgCount === 0) || lostImages || lostText) {
            console.log(`[Smart Fallback] Readability dropped too much content (ImgRatio: ${imgRatio.toFixed(2)}, TxtRatio: ${textRatio.toFixed(2)}). Using Raw HTML to preserve email.`);
            finalContent = combinedContainer.innerHTML;
        } else {
            finalContent = article.content;
            finalTitle = article.title || title;
        };

        return {
            title: finalTitle,
            author: author,
            content: finalContent,
            originalUrl: window.location.href
        };

    } catch (e) {
        console.error(e);
        return { error: e.message };
    }
}

function parseContent(rootNode, defaultTitle) {
    return {
        title: defaultTitle,
        content: rootNode.innerHTML,
        originalUrl: window.location.href
    };
}
