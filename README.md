# ErrorBrief

[Open ErrorBrief](https://sudeep70.github.io/ErrorBrief/)

A free, offline browser tool that extracts recognizable failures from logs, groups repeated messages, masks recognized credentials, and produces a compact report. It does not diagnose root causes.

## Use it

Open the site or download `index.html` from this repository and open it locally. Paste a log, drop a UTF-8 `.log` or `.txt` file, or choose a synthetic sample. Click **Generate report**, review the evidence and redactions, then copy or download the report.

No setup, API key, account, backend or external runtime is required. The application uses an embedded Web Worker, no external scripts, and no network requests. Clipboard access depends on browser permissions; a local copy fallback is included.

## What gets reduced

- Repeated messages are grouped by default after removing recognized leading timestamps and severity prefixes. Component names, message contents, numeric values and stack-frame locations remain significant. Exact grouping is also available.
- Trailing blank separators do not split otherwise identical blocks. Internal whitespace and original line references are preserved.
- A compact report shows one representative per group, up to 20 groups, and one surrounding line on each side by default. Repeated occurrence references are abbreviated after 12 entries. Each block preview is limited to 80 lines / 12,000 characters. Every limit is stated in the output.
- **Detailed export** includes all non-excluded groups, all occurrence references and every distinct original variant without preview limits. Identical blocks are still printed once.
- **Download complete redacted log** preserves the entire log content after masking and newline normalization, including lines not recognized as failures. It is unaffected by report exclusions.
- The UI displays actual Markdown bytes versus input bytes. Short or mostly unique logs can produce a larger report because of formatting; no reduction is promised for every input.

Groups render 20 at a time. Only the first three are expanded initially. Occurrence text is created on demand in batches of 25, so a log with thousands of duplicates does not create thousands of hidden elements on first render.

## Extraction and context

Recognizes common error/fatal severity markers, JSON error severity, failed builds, test failures, standalone Java/JavaScript exception names, JVM uncaught exception headers and Python tracebacks. Keeps recognized stack frames, nested causes, suppressed sections and elided frames together. A new timestamped or levelled event ends the preceding stack block.

Context is configurable from 0–20 lines. Overlapping context is deduplicated with original line references. Excluding a group also removes context belonging only to that group. Blank context lines are omitted. Context is collected around each group's first occurrence; inspect other occurrences or the complete log for later surrounding events.

The 5 MiB limit applies to the input, which is rejected rather than silently truncated when oversized. Compact report preview limits do not discard the underlying log.

## Redaction

Recognizes authorization headers, bearer tokens, complete private-key blocks, common secret assignments/query parameters, and credentials in HTTP and common database URLs. Email and user-home masking are optional. Add custom literal strings for internal hostnames, database names, usernames or secrets in unfamiliar formats.

All inputs are scanned for known values before replacement. A secret discovered later is also masked in earlier references. Longest matching values are replaced in one pass, so short or overlapping literals cannot rewrite generated placeholders. Counts represent actual replacements in the source and optional descriptions, not repeated rendering of the same text. Multiline masks retain blank lines to preserve original line numbering.

**Automatic detection can miss secrets.** No matches does not mean safe to share. Internal metadata is not automatically treated as a credential. Review every export. The redaction limitation sample intentionally demonstrates a missed fake secret.

## Privacy

No uploads, analytics, cookies, localStorage, IndexedDB or automatic saving. The source and masking data stay in page memory. No unredacted replacement map is sent back to the UI by the worker. Clearing the page cancels processing and invalidates previous results. Late file reads and old worker responses cannot overwrite newer edits.

Downloaded files remain on your device according to your browser's download behavior. Original input remains visible in the Original Log pane; report exports use redacted text.

## Verification

Development tests need Node.js 20 or newer, with no package installation:

```sh
node --test tests/errorbrief.test.cjs
```

The review suite contains 47 tests covering extraction, grouping, exports, masking, exclusions, input limits, large repeated logs, and application event/rendering behavior through a simulated DOM. The simulated DOM tests are not a substitute for real-browser testing.

A synthetic Node run processed 60,000 timestamp-varied copies of one error (4,799,999 input bytes) into one group and a 606-byte compact Markdown report in approximately 116 ms. The test prints timing on each run; performance depends on hardware and log structure. This measures processing and export generation, excluding browser rendering, file loading and clipboard access. The compact report intentionally retains one representative; detailed export preserves the variants.

Visual browser, actual clipboard, download and direct `file://` checks for this revision remain outstanding: the review browser blocked the temporary preview URL. No browser security setting was changed.

GitHub Actions runs the Node suite on pull requests and main. The Pages workflow publishes main after merge. A PR does not update the live site until merged and successfully deployed.

## Limitations

Parsing is heuristic: unusual formats may be missed or split, and generic failure wording may produce false positives. Grouping does not prove a common cause. Request IDs and dynamic values in the message are deliberately not normalized. Compact reports may omit groups and shorten evidence as described above; use detailed export or the full log when completeness matters. Detailed exports and inputs with many unique errors or secrets can still consume substantial memory.

## License

MIT. See [LICENSE](LICENSE).
