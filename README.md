# Obsidian Links Auto-Update Plugin

## What it does
- Detects manual edits to heading lines and block IDs in the editor
- Attempts to update internal backlinks across the vault to match the new anchors

## How it works (short)
- Installs a CodeMirror updateListener
- When the user edits a heading or a block ID line, computes old/new values
- Scans markdown files for links that include anchors and updates them

## Limitations / Notes
- Run on a copy of your vault for testing first
- Heading detection is heuristic — it attempts to reproduce Obsidian's slug rules,
  but rare edge-cases may differ from core behavior
- The plugin updates files programmatically and guards against recursion, but
  you should still be careful with large vaults for performance considerations