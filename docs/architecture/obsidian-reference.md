# Obsidian-inspired interface research

## Reference sources

- Obsidian workspace anatomy: https://obsidian.md/help/workspace
- Sidebar and tab groups: https://obsidian.md/help/sidebar
- Ribbon: https://obsidian.md/help/ribbon
- Theme development: https://docs.obsidian.md/themes/build
- CSS styling model: https://docs.obsidian.md/Reference/CSS%20variables/About%20styling
- CSS variable categories: https://docs.obsidian.md/css
- Official sample theme: https://github.com/obsidianmd/obsidian-sample-theme

The official documentation describes a desktop workspace with a persistent left ribbon, collapsible left/right sidebars, tab groups in the central area, and a status bar. The theme system uses CSS variables across foundations, components, editor, plugins, and window elements.

## Reference extraction approach

This project recreates interface patterns and behavior independently. It does not bundle Obsidian's proprietary app code. The official sample theme is used as a reference for the theme-development model; our CSS tokens and components are authored for this project.

## Implemented in the first interface pass

- Application title bar and workspace identity
- Left ribbon with File Explorer, Search, Graph, Bookmarks, Settings
- Hierarchical folder tree and note selection
- Tab strip and tab close controls
- Main document surface with Read and Edit modes
- Markdown rendering for headings, lists, tasks, code, quotes, callouts, links and simple tables
- Right-side Outline, Links and Properties panels
- Split pane with drag-and-drop note tabs
- Command palette and keyboard shortcuts
- Context menus and basic note actions
- Light/dark theme choice and accent colors
- Browser-local prototype persistence
- Responsive narrow-screen navigation behavior

## Not yet implemented

- CodeMirror editor engine and full CommonMark/GFM compatibility
- Persistent D1-backed notes and revision history
- R2 attachment uploads and secure file delivery
- Full graph indexing and force-directed graph view
- Canvas and Bases
- Authentication/access protection
- Offline synchronization and conflict resolution
- Import/export and report generation

## Visual design principles

- Reusable CSS custom properties for color, typography, spacing, radii, and borders
- Low-specificity component styles
- Local assets only
- Keyboard focus and accessible labels on controls
- No remote fonts or external runtime assets
