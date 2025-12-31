/**
 * Picker Helper Script
 * Injected into docs.google.com/picker/ frames
 */

// This script runs inside the Google Picker iframe.
// Its primary goal would be to automate the file selection if possible,
// or at least communicate state back to the main uploader script.

console.log("Send to Play Books: Picker Helper loaded");

// TODO: Investigate if we can programmatically select the file from the download here.
// Taking into account browser security, we likely can't "auto-pick" a file from the user's disk
// without user interaction.
// The "Assisted Manual Upload" flow in uploader.js handles the user interaction part (drag & drop).
