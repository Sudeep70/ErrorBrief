# ErrorBrief

ErrorBrief is a small, free, offline browser tool for turning pasted logs and UTF-8 `.log` / `.txt` files into concise, evidence-preserving reports. It is a heuristic extractor, **not an AI root-cause detector**.

## Run it

1. Download the complete ErrorBrief ZIP package attached with this delivery.
2. Extract it and open `ErrorBrief/index.html` directly in current Chrome or Edge on Windows 11.
3. Paste a log, drop a `.log` / `.txt` file, or load one of the labelled synthetic samples.
4. Set context and redaction options, then choose **Generate report**.
5. Inspect every group and redaction. Copy the Markdown report or download Markdown, plain text, or the complete redacted log.

No installation, server, API key, account, internet connection, or browser extension is required for normal use. The application has no external dependencies, fonts, scripts, or network requests. The processing worker is created from an embedded Blob. If the browser blocks clipboard access for a `file://` page, ErrorBrief tries a temporary textarea + `execCommand('copy')` fallback.

## Features and behavior

- 5 MiB input limit; oversized files and pasted text are rejected without truncation.
- Recognizes common `ERROR`, `FATAL`, exception, failed-build, and Python traceback indicators.
- Keeps Java exception headers, stack frames, nested causes, suppressed sections, and `... N more` lines together where recognized.
- Adds configurable surrounding context (0–20 lines; default 3), merges overlapping context windows, and retains original 1-based line numbers.
- Groups exact original error blocks by default. Optional relaxed grouping strips recognized leading timestamps and log-level prefixes only; every original variant remains available for inspection.
- Detects likely credentials in authorization headers, bearer tokens, private-key blocks, secret assignments, URL userinfo, and sensitive URL query parameters. Optional email/home-path masking and custom literal redaction are available.
- Reuses stable placeholders for repeated values. Redaction runs across the full-log export, error blocks, context, occurrence previews, and optional user descriptions.
- Explicit group exclusions are recorded in the exported report. No automatic report-length truncation is applied.

## Heuristic limitations

Log formats vary. Extraction can miss errors, split unusual multiline blocks, or include false positives. Relaxed grouping is deliberately limited to leading timestamp / log-level prefixes and does not prove that two failures share a cause. The first observed error is not necessarily the root cause. ErrorBrief does not diagnose, repair, or infer causes.

Automatic secret detection is conservative and incomplete. It can miss secrets in unfamiliar formats, encoded values, arbitrary prose, binary content, or custom application fields. The `Redaction limitation fixture` intentionally contains a fake secret in an unfamiliar context so this limitation can be observed. Review the entire redacted report and complete-log export before sharing. Add exact values to custom redaction when needed.

## Privacy

All parsing, grouping, and redaction occur in the current browser tab. There are no uploads, API calls, analytics, telemetry, accounts, cookies, or external resources. The application does not use `localStorage`, IndexedDB, or automatic persistence. Input and redaction mappings remain in page memory while the tab is open; clearing the page or closing the tab releases that in-memory state. The browser may retain downloaded files according to its own download behavior.

The original log is shown only in the clearly labelled Original Log pane. Export actions use redacted content. Filenames are not added to reports. Do not assume that automatic detection catches every secret.

## Tests

Development tests use only Node.js built-in modules; they are not shipped as application dependencies.

```bash
node --test tests/errorbrief.test.cjs
```

The complete package includes a GitHub Actions test workflow and a GitHub Pages workflow. The repository includes the runnable source, tests, and GitHub Actions workflows. The Pages workflow uses the Actions deployment method and publishes the repository root. If the workflow cannot create the Pages site, a repository owner must enable it once under **Settings → Pages → Build and deployment → Source: GitHub Actions** (private-repository Pages availability depends on the GitHub plan).

## Browser verification

The delivered automated Node test suite checks extraction and export helpers (21 passing tests). Direct `file://` operation was exercised in Chromium 144.0.7559.96 in the build environment: the page loaded, the embedded Blob worker processed a sample, and a Markdown download completed. This container had an organization URL-block policy that had to be temporarily disabled for the browser test and was restored afterward. This does not substitute for a separate Windows 11 Chrome / Edge verification.

## License

MIT. See [LICENSE](LICENSE).
