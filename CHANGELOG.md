# Changelog

## v1.7.1 - 21.12.2026

- Double-click to select a word in a sequence diagram step. Triple-click to select the entire description, then press Ctrl+C to copy it without the step number or extra line breaks from wrapping.
- Hovering over a step description in a sequence diagram no longer shows a tooltip that repeats the text and obscures the diagram.

## v1.7.0 - 17.12.2026

- Drag the first vertical line in a sequence diagram to resize step descriptions and reposition the operations.
- Use Ctrl+Tab and Ctrl+Shift+Tab to cycle through diagram tabs in the active pane.
- Optimizations:
  - Replaced PowerShell with a compiled Windows access helper for model reads. Concurrent requests share in-progress access checks and repository lookups.
  - Downloads and exports reuse TCP connections, and class diagrams reuse class definitions within each download.
  - Automatic retries now stop after repeated download failures. Saved items are preserved, and the Reader shows how to retry.

## v1.6.4 - 10.12.2026

- Minor UX/UI improvements.

## v1.6.3 - 3.12.2026

- Fixed step numbering and note display in sequence diagrams.

## v1.6.2 - 3.12.2026

- You can now search inside locally saved diagrams from the left sidebar.
- Local copies now save sequence diagram references after downloading diagrams and fetch other missing details when you open them.

## v1.6.1 - 3.12.2026

- Opening a model online now saves a separate local copy, so you can compare changes even when the version on the server stays the same. Copies are named `Repository / Model _YYMMDD`; additional downloads on the same day get `_v2`, `_v3`, and so on.
- Local copies can be renamed in **Open model** without changing the model on the server.
- Various minor UI and UX improvements.

## v1.6.0 - 2.12.2026

- Added side-by-side comparison of local models.
- Added support for opening multiple models in separate windows.
- Added diagram printing.
- Local copies now download diagrams in the background for faster browsing and offline comparison.
- Improved sequence diagram readability.
- Fixed Select Reader processes remaining active after the last window closed.

## v1.5.1 - 2.12.2026

- Added **Last changed on** and **Last changed by** to diagram details.
- The **Open model** dialog now lists local copies first, above recently opened online models.

## v1.5.0 - 1.12.2026

- Added a per-user Windows installer with Start menu and optional desktop shortcuts, in-place upgrades and uninstallation.
- Installed builds keep local model copies, logs and default exports outside the installation directory; portable builds retain their existing layout.
- The update notification downloads the Windows setup and opens the corresponding GitHub release page.
- Fixed rendering of various diagram types, including state, concept-state, BPMN, use case, class, General Graphics and table relationships.
- Unified diagram controls: scrolling pans, Ctrl+scroll zooms, with consistent text selection and dragging.
- Added pinned and draggable tabs, multi-row tab headers and tab context menus.
- Improved diagram search responsiveness, filtering and keyboard shortcuts.
- Added element and attribute text copying, SQD and CLD navigation links, and element details across diagram types.
- Various UI and UX improvements, including multi-pane controls, collapsible inspectors, diagram fitting and a consistent English interface.
- Added a changelog.

## v1.4.1 - 1.12.2026

- Added searchable repository and model selectors and kept the model picker heading visible.
- Grouped connection diagnostics into a collapsed section.
- Preserved association multiplicities and aggregation in Markdown exports.
- Simplified progress reporting for active exports.

## v1.4.0 - 30.11.2026

- Added relationship browsing.
- Improved class diagram routing to follow Select Architect layouts.

## v1.3.0 - 26.11.2026

- Made class diagrams more compact.
- Unified navigation and improved search.

## v1.2.0 - 24.11.2026

- Improved class diagram readability.
- Added bounded diagnostic logging.

## v1.1.0 - 24.11.2026

- Improved class diagram layout.
- Added notifications when a new release is available.

## v1.0.0 - 24.11.2026

- Provided portable, read-only model browsing, local copies and Markdown export.
