/**
 * Simple EPUB Generator using JSZip
 * Depends on JSZip being available globally or imported.
 */
(function (global) {

    class EpubGenerator {
        constructor() {
            this.zip = new JSZip();
        }

        async generate(title, contentHtml, author = 'SendBooks') {
            const zip = this.zip;
            const uuid = 'urn:uuid:' + crypto.randomUUID();
            // 1. Sanitize Title & Author (Strip Control Chars & XML Entities)
            const cleanTitleString = sanitizeXmlString(title);
            const safeTitle = cleanTitleString.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const cleanAuthorString = sanitizeXmlString(author);
            const safeAuthor = cleanAuthorString.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const dateStr = new Date().toISOString().split('.')[0] + 'Z';

            // 1. mimetype (must be first, uncompressed)
            zip.file("mimetype", "application/epub+zip", { compression: "STORE" });

            // 2. Container
            zip.folder("META-INF").file("container.xml", `<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
    <rootfiles>
        <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
    </rootfiles>
</container>`);

            const oebps = zip.folder("OEBPS");
            const imagesFolder = oebps.folder("images");

            // Helper: Strip invalid XML characters
            function sanitizeXmlString(str) {
                // Remove control characters 0x00-0x08, 0x0B, 0x0C, 0x0E-0x1F
                return str.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
            }

            // 3. Process Content (STRICT WHITELIST + IMAGES)
            const parser = new DOMParser();
            const preCleaned = contentHtml.replace(/&nbsp;/g, '&#160;');
            const doc = parser.parseFromString(preCleaned, 'text/html');

            // Allowed tags - Added 'img'
            const ALLOWED_TAGS = new Set([
                'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
                'p', 'br', 'hr',
                'ul', 'ol', 'li',
                'blockquote',
                'b', 'strong', 'i', 'em', 'u', 'code', 'pre',
                'img', 'a'
            ]);

            const manifestItems = [];
            let imgCount = 0;

            // Helper to fetch via Background Script (bypasses CORS/CORB)
            // Helper to fetch via Background Script (bypasses CORS/CORB)
            // v42: STRICT Image Processing (JPG/PNG ONLY)
            async function processImage(imgNode) {
                const src = imgNode.getAttribute('src');
                // v49/50: Removed data: check to allow base64 images
                if (!src) return null;

                // Skip SVG images - not supported in EPUB
                if (src.includes('image/svg+xml') || src.endsWith('.svg')) {
                    console.warn("Image Dropped (SVG not supported):", src.substring(0, 100));
                    return null;
                }

                try {
                    let blob = null;

                    // CASE 1: Data URIs (Base64)
                    if (src.startsWith('data:')) {
                        const parts = src.split(',');
                        if (parts.length > 1) {
                            const mimeMatch = parts[0].match(/:(.*?);/);
                            const mimeType = mimeMatch ? mimeMatch[1] : 'image/jpeg'; // fallback
                            const bstr = atob(parts[1]);
                            let n = bstr.length;
                            const u8arr = new Uint8Array(n);
                            while (n--) {
                                u8arr[n] = bstr.charCodeAt(n);
                            }
                            blob = new Blob([u8arr], { type: mimeType });
                        }
                    } else {
                        // CASE 2: Remote URLs
                        // A. Try Direct Fetch
                        try {
                            const response = await fetch(src, { credentials: 'include' });
                            if (response.ok) blob = await response.blob();
                        } catch (e) {
                            // console.warn("Direct Fetch Failed:", src, e);
                        }

                        // B. Fallback to Background Fetch
                        if (!blob) {
                            blob = await fetchViaBackground(src);
                        }
                    }

                    // Validation: Must be Blob, > 500 bytes (Skip tiny spacers/trackers, keep small icons)
                    if (!blob || blob.size < 500) {
                        // console.warn("Image Dropped (Too Small or Null):", src, blob ? blob.size : 'null');
                        return null;
                    }

                    // v47/48: MAGIC BYTE SNIFFING
                    let mime = blob.type;
                    let ext = null;

                    if (mime === "image/jpeg" || mime === "image/jpg") {
                        ext = "jpg"; mime = "image/jpeg";
                    } else if (mime === "image/png") {
                        ext = "png"; mime = "image/png";
                    } else if (mime === "image/gif") {
                        ext = "gif"; mime = "image/gif";
                    } else if (mime === "image/webp") {
                        ext = "webp"; mime = "image/webp";
                    } else {
                        // Sniff Header if MIME is generic or missing
                        const header = await readFileHeader(blob);
                        if (header.startsWith("ffd8")) {
                            ext = "jpg"; mime = "image/jpeg";
                        } else if (header.startsWith("89504e47")) {
                            ext = "png"; mime = "image/png";
                        } else if (header.startsWith("47494638")) { // GIF8
                            ext = "gif"; mime = "image/gif";
                        } else if (header.startsWith("52494646")) { // RIFF (WebP container)
                            ext = "webp"; mime = "image/webp";
                        } else {
                            console.warn("Image Dropped (Unsupported MIME/Header):", src, mime, header);
                            return null;
                        }
                    }

                    const filename = `img_${imgCount}.${ext}`;
                    const zipPath = `images/${filename}`;

                    // Add to ZIP
                    imagesFolder.file(filename, blob);
                    manifestItems.push(`<item id="img_${imgCount}" href="${zipPath}" media-type="${mime}"/>`);
                    imgCount++;

                    // console.log("Image Added:", filename, src);
                    return zipPath;

                } catch (e) {
                    console.error("Process Image Error:", src, e);
                    return null;
                }
            }

            // Helper: Fetch via Background (Request) - Promise Based
            async function fetchViaBackground(url) {
                if (!global.chrome || !global.chrome.runtime) return null;

                try {
                    // MV3: calling sendMessage without callback returns a Promise
                    const response = await global.chrome.runtime.sendMessage({ action: 'FETCH_IMAGE', data: { url } });

                    if (response && response.success && response.base64) {
                        // Convert Base64 -> Blob
                        const parts = response.base64.split(',');
                        const type = response.type || 'image/jpeg';
                        const b64 = parts.length > 1 ? parts[1] : parts[0];
                        const bin = atob(b64);
                        const len = bin.length;
                        const u8 = new Uint8Array(len);
                        for (let i = 0; i < len; i++) {
                            u8[i] = bin.charCodeAt(i);
                        }
                        return new Blob([u8], { type: type });
                    }
                } catch (e) {
                    // This catches "Message channel closed" and "Service worker inactive" errors cleanly
                    console.warn("BG Fetch Failed (silenced):", url, e.message);
                }
                return null;
            }

            // Helper: Read first 4 bytes as Hex
            function readFileHeader(blob) {
                return new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onloadend = function (e) {
                        const arr = (new Uint8Array(e.target.result)).subarray(0, 4);
                        let header = "";
                        for (let i = 0; i < arr.length; i++) {
                            header += arr[i].toString(16).padStart(2, "0");
                        }
                        resolve(header);
                    };
                    reader.onerror = () => resolve("");
                    reader.readAsArrayBuffer(blob.slice(0, 4));
                });
            }

            // PASS 1: Sequential Image Fetching (Fixed Race Condition)
            const allImages = Array.from(doc.querySelectorAll('img'));
            const imageMap = new Map();
            const MAX_IMAGES = 50; // v71: Prevent massive books
            let processedCount = 0;

            for (const img of allImages) {
                if (processedCount >= MAX_IMAGES) {
                    console.log("MAX_IMAGES limit reached, skipping rest.");
                    break;
                }
                const src = img.getAttribute('src');
                if (src) {
                    const localPath = await processImage(img);
                    if (localPath) {
                        imageMap.set(src, localPath);
                        processedCount++;
                    }
                }
            }

            // PASS 2: Recursive Sanitizer & Structure Enforcer
            // Enforce Strict XHTML 1.1 Nesting Rules

            const BLOCK_TAGS = new Set([
                'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
                'ul', 'ol', 'blockquote', 'hr', 'pre', 'div', 'img'
            ]);

            // v70: Tags that only allow inline (phrasing) content.
            // If these contain block-level tags, we split them.
            const PHRASING_TAGS = new Set([
                'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a'
            ]);

            function sanitize(node) {
                if (node.nodeType === 3) return node; // Text
                if (node.nodeType !== 1) return null; // Ignore comments

                const tagName = node.tagName.toLowerCase();

                // Recursively sanitize children first
                const validChildren = [];
                node.childNodes.forEach(child => {
                    const s = sanitize(child);
                    if (s) {
                        if (s.nodeType === 11) { // Fragment
                            s.childNodes.forEach(c => validChildren.push(c));
                        } else {
                            validChildren.push(s);
                        }
                    }
                });

                if (ALLOWED_TAGS.has(tagName)) {
                    // ATTRIBUTE STRIPPING (v41 Strict)
                    // We only allow specific attributes on specific tags.

                    // RULE 1: ANCHOR 'a' -> No Blocks (except img), No Nested S
                    if (tagName === 'a') {
                        const hasBlock = validChildren.some(c => {
                            if (c.nodeType !== 1) return false;
                            const t = c.tagName.toLowerCase();
                            return BLOCK_TAGS.has(t) && t !== 'img';
                        });
                        const hasAnchor = validChildren.some(c => c.nodeType === 1 && c.tagName.toLowerCase() === 'a');

                        // If invalid content, UNWRAP it (keep children, lose link)
                        if (hasBlock || hasAnchor) {
                            const frag = doc.createDocumentFragment();
                            validChildren.forEach(c => frag.appendChild(c));
                            return frag;
                        }

                        const newA = doc.createElementNS('http://www.w3.org/1999/xhtml', 'a');
                        const href = node.getAttribute('href');
                        if (href) newA.setAttribute('href', href); // ONLY href
                        validChildren.forEach(c => newA.appendChild(c));
                        return newA;
                    }

                    // RULE 2: LISTS 'ul', 'ol' -> Only 'li' children
                    if (tagName === 'ul' || tagName === 'ol') {
                        const newList = doc.createElementNS('http://www.w3.org/1999/xhtml', tagName);
                        validChildren.forEach(c => {
                            if (c.nodeType === 1 && c.tagName.toLowerCase() === 'li') {
                                newList.appendChild(c);
                            } else if (c.nodeType === 3 && !c.textContent.trim()) {
                                // Ignore whitespace
                            } else {
                                // Wrap non-li content in li
                                const newLi = doc.createElementNS('http://www.w3.org/1999/xhtml', 'li');
                                newLi.appendChild(c);
                                newList.appendChild(newLi);
                            }
                        });
                        if (newList.childNodes.length === 0) return null; // Remove empty lists
                        return newList;
                    }

                    // RULE 3: IMAGES (RESTORED)
                    if (tagName === 'img') {
                        const originalSrc = node.getAttribute('src');
                        const localPath = imageMap.get(originalSrc);
                        if (localPath) {
                            const newImg = doc.createElementNS('http://www.w3.org/1999/xhtml', 'img');
                            newImg.setAttribute('src', localPath);
                            // Ensure alt text is safe
                            let alt = node.getAttribute('alt') || 'Image';
                            alt = alt.replace(/[<>]/g, '');
                            newImg.setAttribute('alt', alt);
                            newImg.setAttribute('style', 'max-width: 100%; height: auto;');
                            return newImg;
                        }
                        return null; // Drop images that failed processing
                    }

                    // RULE 4: Phrasing Context Enforcer (v70)
                    // Tags like <p>, <a>, <h1>-<h6> cannot contain block elements in XHTML 1.1
                    if (PHRASING_TAGS.has(tagName)) {
                        const hasBlockChild = validChildren.some(c => c.nodeType === 1 && BLOCK_TAGS.has(c.tagName.toLowerCase()));
                        if (hasBlockChild) {
                            // If it contains blocks, we unwrap THIS tag and return its children as a fragment.
                            // This effectively "splits" the invalid structure and lets the parent/body handle the blocks.
                            const frag = doc.createDocumentFragment();
                            validChildren.forEach(c => frag.appendChild(c));
                            return frag;
                        }
                    }

                    // NORMAL ALLOWED TAGS
                    // v71 Hardened Cleanup: Strip ALL attributes including id, class, and style
                    // (Except specific ones like href for 'a' or src/alt for 'img')
                    const newNode = doc.createElementNS('http://www.w3.org/1999/xhtml', tagName);
                    validChildren.forEach(c => newNode.appendChild(c));
                    return newNode;

                } else {
                    // UNWRAP unknown tags
                    const frag = doc.createDocumentFragment();
                    validChildren.forEach(c => frag.appendChild(c));
                    return frag;
                }
            }

            // Create new Body
            const cleanBody = doc.createElementNS('http://www.w3.org/1999/xhtml', 'body');
            let inlineBuffer = [];

            function flushBuffer() {
                if (inlineBuffer.length > 0) {
                    const p = doc.createElementNS('http://www.w3.org/1999/xhtml', 'p');
                    inlineBuffer.forEach(n => p.appendChild(n));
                    cleanBody.appendChild(p);
                    inlineBuffer = [];
                }
            }

            // Sanitize Body
            doc.body.childNodes.forEach(child => {
                const sane = sanitize(child);
                if (!sane) return;

                const nodes = (sane.nodeType === 11) ? Array.from(sane.childNodes) : [sane];

                nodes.forEach(node => {
                    const isElement = node.nodeType === 1;
                    const tag = isElement ? node.tagName.toLowerCase() : '';

                    const isBlock = isElement && BLOCK_TAGS.has(tag);

                    if (tag === 'img' && BLOCK_TAGS.has('img')) {
                        // v70: standalone images must be in their own block
                        flushBuffer();
                        const p = doc.createElementNS('http://www.w3.org/1999/xhtml', 'p');
                        p.appendChild(node);
                        cleanBody.appendChild(p);
                    } else if (isBlock) {
                        flushBuffer();
                        cleanBody.appendChild(node);
                    } else if (isElement && tag === 'li') {
                        // FIX: Orphan LI -> Wrap in UL
                        flushBuffer();
                        const ul = doc.createElementNS('http://www.w3.org/1999/xhtml', 'ul');
                        ul.appendChild(node);
                        cleanBody.appendChild(ul);
                    } else {
                        // Inline
                        if (node.nodeType === 3 && !node.textContent.trim()) {
                            // ignore whitespace
                        } else {
                            inlineBuffer.push(node);
                        }
                    }
                });
            });
            flushBuffer();

            const serializer = new XMLSerializer();
            let xhtmlContent = "";
            cleanBody.childNodes.forEach(child => {
                xhtmlContent += serializer.serializeToString(child);
            });

            if (!xhtmlContent.trim()) xhtmlContent = "<p>[No readable content]</p>";

            // 4. Generate Cover - SUPPRESSED (Bare Bones)
            // No cover.xhtml file created.

            // CLEAN FINAL XML STRING for content
            xhtmlContent = sanitizeXmlString(xhtmlContent);

            // 5. Content XHTML (Strict XHTML 1.1 - NO CSS)
            const xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd">
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
<head>
    <title>${safeTitle}</title>
</head>
<body>
    <h1>${safeTitle}</h1>
    ${xhtmlContent}
</body>
</html>`;
            oebps.file("content.xhtml", sanitizeXmlString(xhtml));

            // 6. Package (OPF) - EPUB 3.0
            const opf = `<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="BookId" version="3.0">
    <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
        <dc:title>${safeTitle}</dc:title>
        <dc:language>en-US</dc:language>
        <dc:identifier id="BookId">${uuid}</dc:identifier>
        <dc:creator>${safeAuthor}</dc:creator>
        <dc:date>${dateStr}</dc:date>
        <meta property="dcterms:modified">${dateStr}</meta>
    </metadata>
    <manifest>
        <item id="content" href="content.xhtml" media-type="application/xhtml+xml"/>
        <item id="toc" href="toc.ncx" media-type="application/x-dtbncx+xml"/>
        <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
        ${manifestItems.join('\n        ')}
    </manifest>
    <spine toc="toc">
        <itemref idref="content"/>
    </spine>
</package>`;
            oebps.file("content.opf", opf);

            // 6.5 Navigation (EPUB 3.0 Nav)
            const nav = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Navigation</title></head>
<body>
    <nav epub:type="toc" id="toc">
        <h1>Table of Contents</h1>
        <ol>
            <li><a href="content.xhtml">Start Reading</a></li>
        </ol>
    </nav>
</body>
</html>`;
            oebps.file("nav.xhtml", nav);

            // 7. TOC (NCX)
            const ncx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
    <head>
        <meta name="dtb:uid" content="${uuid}"/>
        <meta name="dtb:depth" content="1"/>
        <meta name="dtb:totalPageCount" content="0"/>
        <meta name="dtb:maxPageNumber" content="0"/>
    </head>
    <docTitle>
        <text>${safeTitle}</text>
    </docTitle>
    <navMap>
        <navPoint id="navPoint-1" playOrder="1">
            <navLabel>
                <text>Start Reading</text>
            </navLabel>
            <content src="content.xhtml"/>
        </navPoint>
    </navMap>
</ncx>`;
            oebps.file("toc.ncx", ncx);

            // Generate Blob
            return await zip.generateAsync({ type: "blob", mimeType: "application/epub+zip" });
        }
    }

    global.EpubGenerator = EpubGenerator;

})(this);
