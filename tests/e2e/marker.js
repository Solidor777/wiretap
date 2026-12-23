// Long-lived marker process for terminal e2e: prints a stable marker, then ticks forever so the session
// persists for assertions. Launched as `node tests/e2e/marker.js`, with no nested quotes: node-pty's Windows
// arg-escaping mangles inline `node -e "..."`, and the session then ends at once.
// Print the marker on its own line so xterm's clear() (which keeps the cursor line) removes it; the dots
// then tick on the following line, keeping the session alive.
// The process id tells one launch of this script from the next; the semicolon ends it, so a cut-off id never matches.
process.stdout.write(`READY-MARK pid ${process.pid};\r\n`);
setInterval(() => process.stdout.write('.'), 300);
