/**
 * Generic Page Parser
 * Scrapes current page, creates EPUB, and triggers upload flow.
 * Strategy: Use Readability for clean extraction, with fallback to raw content.
 */
(function () {
    if (window.hasRunPageParser) {
        console.log("Page parser already loaded.");
        return;
    }
    window.hasRunPageParser = true;

    function notify(msg) {
        console.log("[SendBooks]", msg);
    }

    async function processPage() {
        try {
            notify("Starting full-page processing...");

            const hostname = window.location.hostname;
            const isSpecialSite = hostname.includes('news.google.com') || hostname.includes('wsj.com');

            // 1. Check dependencies
            if (typeof JSZip === 'undefined' || typeof EpubGenerator === 'undefined') {
                alert("Error: Missing libraries. Please try again.");
                return;
            }

            // 1.5. Trigger lazy-loaded images by scrolling to bottom
            // v62 restoration: Skip scrolling for special sites to minimize DOM changes
            if (!isSpecialSite) {
                notify("Triggering lazy-loaded images...");
                const originalScrollPos = window.scrollY;
                window.scrollTo(0, document.body.scrollHeight);
                await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second for images to load
                window.scrollTo(0, originalScrollPos); // Restore scroll position
            }

            // 2. Parse & Clean Content
            notify("Cloning document...");
            const clone = document.body.cloneNode(true);
            const parser = new DOMParser();

            // A. Remove Technical Junk (Super Clean v0.93)
            const junkSelectors = [
                'script', 'style', 'noscript', 'iframe', 'svg', 'canvas',
                'audio', 'video', 'picture', 'source', 'object', 'meta', 'link',
                'button', 'input', 'textarea', 'select', 'form',
                'nav', 'header', 'footer', 'aside', 'embed', 'applet',
                '[role="navigation"]', '[role="banner"]', '[role="contentinfo"]',
                '[role="search"]', '[role="complementary"]',
                '[aria-hidden="true"]', '.ad', '.ads', '.advertisement',
                '.popup', '.modal', '.cookie-banner', '.newsletter-signup',
                '.social-share', '.related-articles', '.sidebar',
                '.wsj-ad-breaker', '.media-object-video', '.video-player',
                'amp-analytics', 'amp-auto-ads', 'amp-ad'
            ];

            junkSelectors.forEach(sel => {
                const nodes = clone.querySelectorAll(sel);
                nodes.forEach(n => n.remove());
            });

            // B. Aggressively strip Style and Class attributes (v0.93)
            // This prevents complex CSS from breaking the EPUB parser or creating massive files
            const allElements = clone.querySelectorAll('*');
            allElements.forEach(el => {
                el.removeAttribute('class');
                el.removeAttribute('style');
                el.removeAttribute('id');
                el.removeAttribute('loading');
                el.removeAttribute('srcset');
                el.removeAttribute('sizes');
            });

            // B. FIX RELATIVE URLs & SANITIZE LINKS
            const allLinks = clone.querySelectorAll('a');
            allLinks.forEach(a => {
                // .href property returns the absolute URL resolved by browser
                if (a.href) {
                    // Filter out javascript: links (Play Books hates them)
                    if (a.href.toLowerCase().startsWith('javascript:')) {
                        a.removeAttribute('href'); // Make it non-clickable
                    } else {
                        a.setAttribute('href', a.href);
                    }
                } else {
                    a.removeAttribute('href');
                }
            });

            // C. FIX LAZY LOADING & RESPONSIVE IMAGES (from Gmail logic)
            const allImages = clone.querySelectorAll('img');
            allImages.forEach(img => {
                // A. Check for data-attributes (Lazy Loading)
                const realSrc = img.getAttribute('data-src') ||
                    img.getAttribute('original-src') ||
                    img.getAttribute('data-url');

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
                } else if (img.src) {
                    // Fallback: use existing src
                    img.setAttribute('src', img.src);
                }

                // Fix Protocol-relative URLs
                const src = img.getAttribute('src');
                if (src && src.startsWith('//')) {
                    img.setAttribute('src', 'https:' + src);
                }

                img.removeAttribute('srcset');
                img.removeAttribute('loading');
            });

            const pageTitle = document.title || "Web Page Export";

            // Use Readability with HYBRID FALLBACK (like Gmail)
            notify("Parsing content...");
            let finalContent;
            let finalTitle = pageTitle;
            let finalAuthor = "Web Page";

            // v77: Enhanced Author/Copyright Extraction logic
            function getAuthor(articleObj) {
                if (articleObj && articleObj.byline) return articleObj.byline;

                // 1. Meta Tags (Author/Site Name/Copyright)
                const meta = document.querySelector('meta[name="author"], meta[property="article:author"], meta[name="copyright"], meta[property="og:site_name"], meta[name="publisher"]');
                if (meta && meta.getAttribute('content')) return meta.getAttribute('content').trim();

                // 2. LD+JSON (Structured Metadata)
                try {
                    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
                    for (const s of scripts) {
                        const json = JSON.parse(s.innerText);
                        const items = Array.isArray(json) ? json : [json];
                        for (const item of items) {
                            const author = item.author?.name || item.author?.[0]?.name || item.publisher?.name || item.brand?.name;
                            if (author) return author;
                        }
                    }
                } catch (e) { }

                // 3. Search for copyright patterns in Footer/Body text
                const footer = document.querySelector('footer');
                const textSource = (footer ? footer.innerText : '') + " " + document.body.innerText.slice(-2000);
                const cpMatch = textSource.match(/(?:©|Copyright|Published by)\s*(?:\d{4})?\s*([^.\n|]{2,100})/i);
                if (cpMatch && cpMatch[1]) return cpMatch[1].trim();

                // 4. Raw HTML Fallback (for Google News scripts/comments)
                const rawHtml = document.documentElement.outerHTML.substring(0, 20000);
                const rawMatch = rawHtml.match(/Copyright\s*(?:©)?\s*(?:\d{4})?\s*([^"'{}\[\]\n]{2,60})/i);
                if (rawMatch && rawMatch[1]) {
                    let found = rawMatch[1].trim();
                    if (found.toLowerCase().includes('google')) return "Google News";
                    return found;
                }

                return "Web Page";
            }

            // v72 restoration: Bypass Readability for special sites (Google News and WSJ)
            if (isSpecialSite) {
                notify("Special site detected: Using raw HTML strategy (v72 restorer)");

                // Extra cleaning for special sites to avoid Play Books "Processing Failed"
                // 1. Remove hidden elements
                const extraJunk = clone.querySelectorAll('[style*="display: none"], .hidden, .hide, .visually-hidden, script, style, noscript, iframe');
                extraJunk.forEach(el => el.remove());

                // 2. Specific fixes for WSJ/Google News noise
                if (hostname.includes('wsj.com')) {
                    // Remove dynamic parts that often include broken XHTML
                    clone.querySelectorAll('.wsj-ad-breaker, .media-object-video, .video-player').forEach(el => el.remove());
                }

                finalContent = clone.innerHTML;
                finalTitle = pageTitle;
                finalAuthor = getAuthor(null);
            } else if (typeof Readability !== 'undefined') {
                const tempDoc = parser.parseFromString(clone.innerHTML, 'text/html');
                const reader = new Readability(tempDoc);
                const article = reader.parse();

                // HYBRID FALLBACK STRATEGY
                // ... (lines 152-176) ...
                const sourceImgCount = clone.querySelectorAll('img').length;
                const sourceTextLen = clone.innerText.length;

                let outImgCount = 0;
                let outTextLen = 0;

                if (article && article.content) {
                    const articleDoc = parser.parseFromString(article.content, 'text/html');
                    outImgCount = articleDoc.querySelectorAll('img').length;
                    outTextLen = article.textContent.length;
                }

                const imgRatio = sourceImgCount > 0 ? (outImgCount / sourceImgCount) : 1;
                const textRatio = sourceTextLen > 100 ? (outTextLen / sourceTextLen) : 1;

                console.log(`Retention Stats - Images: ${outImgCount}/${sourceImgCount} (${(imgRatio * 100).toFixed(0)}%), Text: ${outTextLen}/${sourceTextLen} (${(textRatio * 100).toFixed(0)}%)`);

                const lostImages = (sourceImgCount > 5 && imgRatio < 0.5);
                const lostText = (sourceTextLen > 200 && textRatio < 0.4);

                if (!article || !article.content || lostImages || lostText) {
                    notify(`Using raw HTML (Readability stripped too much: ImgRatio=${imgRatio.toFixed(2)}, TxtRatio=${textRatio.toFixed(2)})`);
                    finalContent = clone.innerHTML;
                    finalTitle = pageTitle;
                    finalAuthor = getAuthor(article);
                } else {
                    notify("Using Readability extracted content");
                    finalContent = article.content;
                    finalTitle = article.title || pageTitle;
                    finalAuthor = getAuthor(article);
                }
            } else {
                notify("Readability not available, using raw content");
                finalContent = clone.innerHTML;
            }

            notify("Content prepared. Length: " + finalContent.length);

            // 3. Generate EPUB
            const generator = new EpubGenerator();

            // v0.94 "Naked Mode" for US Google News / WSJ stability
            if (isSpecialSite) {
                notify("Naked Mode: Flattening structure...");
                const nakedDoc = parser.parseFromString(finalContent, 'text/html');

                // Recursively unwrap non-semantic containers
                const containers = nakedDoc.querySelectorAll('div, span, section, article, main');
                containers.forEach(el => {
                    while (el.firstChild) {
                        el.parentNode.insertBefore(el.firstChild, el);
                    }
                    el.remove();
                });

                finalContent = nakedDoc.body.innerHTML;
            }

            const epubBlob = await generator.generate(finalTitle, finalContent, finalAuthor);

            // Convert Blob to Base64
            const fileReader = new FileReader();
            fileReader.readAsDataURL(epubBlob);
            fileReader.onloadend = async function () { // Made async to use await
                const base64Data = fileReader.result;

                console.log("Parser: Exporting EPUB via Storage...");

                // Save to storage first (Avoids message size limits)
                await chrome.storage.local.set({
                    'pendingUpload': {
                        title: finalTitle,
                        epubData: base64Data,
                        timestamp: Date.now()
                    }
                });

                // Notify background script
                chrome.runtime.sendMessage({ action: "UPLOAD_READY" });

                notify("Sent to background for upload.");
            };
        } catch (error) {
            console.error("[SendBooks] Processing failed:", error);
            alert("Failed to process page: " + error.message + "\n\nCheck the console for details.");
        }
    }

    // Run immediately
    processPage();

})();
