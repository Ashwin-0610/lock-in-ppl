/** Save text as a file in the browser (no server involved). */
export function downloadText(filename: string, text: string, type = "application/x-ndjson") {
  const url = URL.createObjectURL(new Blob([text], { type })); const a = document.createElement("a"); a.href = url; a.download = filename.replace(/[^\w.\- ]+/g, "_"); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
