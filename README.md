# Send to Play Books (Chrome Extension)

A Chrome extension that lets you send Gmail newsletters and web articles directly to your Google Play Books library as EPUBs.

## Features
- **One-Click Generation**: Adds a "Send to Play Books" button to Gmail.
- **Smart Parsing**: Uses Readability to extract clean article content.
- **EPUB 2.0 Generation**: Creates valid EPUB files compatible with Play Books.
- **Image Support**: Fetches and embeds images securely.
- **Assisted Upload**: Automatically opens the Play Books upload page and handles the file handover.

## Installation

### From Source (Developer Mode)

1.  **Clone the repository**:
    ```bash
    git clone https://github.com/staug-tech/send-to-play-books.git
    ```
2.  Open **Google Chrome**.
3.  Go to `chrome://extensions`.
4.  Enable **Developer mode** (toggle in the top-right corner).
5.  Click **Load unpacked**.
6.  Select the **SendBooks** folder you cloned.

## Usage

1.  Open an email in **Gmail**.
2.  Look for the **"Send to Play Books"** button (next to the subject line or in the toolbar).
3.  Click it to generate the book.
4.  A helper page will open and download the `.epub` file.
5.  The Google Play Books upload page will open automatically.
6.  A blue banner will appear. **Click "Upload Book 🚀"** (or manually drag the file into the box).

## Troubleshooting

-   **"Processing Failed"**: This usually means the content contained very strange formatting. Try a simpler source.
-   **No Button**: Refresh Gmail. The script injects into the DOM, and sometimes Gmail's dynamic updates hide it.
-   **Images Missing**: Some images are protected or blocked by security policies. The extension skips them to ensure the book still opens.

## License

This project is licensed under the MIT License - see the [LICENSE](LICENSE) file for details.
