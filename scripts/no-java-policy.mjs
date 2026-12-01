/** Run only the owned test application with the same no-Java policy used by
 * native preflight. Neither the user's application nor shell is affected. */
export const noJavaPolicy = `(version 1)
(allow default)
(deny process-exec (regex #".*/(java|javac|jshell)$"))
(deny file-read* (subpath "/Library/Java") (subpath "/opt/homebrew/Cellar/openjdk") (subpath "/opt/homebrew/opt/openjdk") (subpath "/usr/local/opt/openjdk") (regex #".*/(libjvm|libjli)[.]dylib$"))`;

/** Chrome's nested macOS policy cannot initialise inside sandbox-exec.
 * This launcher belongs only to the isolated test vault. The outer policy
 * still forbids Java for Obsidian and every PDF subprocess. */
export async function testPdfBrowser(directory) {
  const { writeFile } = await import('node:fs/promises');
  const path = await import('node:path');
  const launcher = path.join(directory, 'pdf-browser');
  await writeFile(launcher, '#!/bin/sh\nexec "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --no-sandbox "$@"\n', { mode: 0o755 });
  return launcher;
}
