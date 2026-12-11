---
trigger: model_decision
description: Apply shadcn/ui design patterns, visual hierarchy, button/badge separation, and data-table conventions whenever creating, fixing, or refactoring any frontend UI, CSS, or view component.
---

# Rule: shadcn/ui Standard for UI Fixes & Components

When fixing, polishing, or building any UI in this project (Vanilla JS SPA + CSS), ALWAYS follow the component architecture and visual grammar of **shadcn/ui** (`https://ui.shadcn.com/`), adapted to the NetViet HR brand accent (`#EE4D2D`).

---

## 1. Button Hierarchy & Variants
- **`default` (Primary CTA)**: Reserve strictly for **one** primary action per view or toolbar (e.g., `+ Thêm ứng viên`, `Lưu thay đổi`).
- **`outline`**: Use for secondary toolbar buttons, primary row buttons (e.g., `Xử lý`), and filter triggers (with `border-dashed` for faceted filters).
- **`secondary`**: Muted neutral fill (`#F1F5F9` / `#334155`) for low-emphasis standalone actions.
- **`ghost` / `ghost-icon`**: Transparent at rest, subtle `#F1F5F9` hover. Mandatory for repeating controls inside dense UI (row `...` triggers, sortable table headers, icon actions) so tables stay visually calm.
- **`destructive`**: Use subtle red tint (`#FEF2F2` bg, `#DC2626` text) or red text inside a dropdown menu item. **Never** place a raw red delete button inline next to normal row actions where users can misclick.
- **Sizing**: Rectangular rounded geometry (`6px–8px`), consistent heights (`30px–32px` default, `24px` compact `xs`), `font-weight: 500`, `14px–16px` Lucide icons.

## 2. Strict Separation: Badge vs. Button (No "Badge Soup")
- **Badges are passive metadata**, not buttons: `height: 20px`, `rounded-full`, `font-size: 11px`, `font-weight: 600`, `12px` icons.
- Default to **`outline`** (`#FFFFFF` bg, `#E2E8F0` border, `#334155` text) or **`secondary`** (`#F1F5F9` bg, `#475569` text) for IDs (`APP-xxxx`), tags, and file chips.
- **Never** mix multiple colored box buttons (`Xem chi tiết`, `Chấm lại`) inline next to status pills in the same table cell.
- For repeating status/metadata indicators (e.g., email status, budget status, priority), prefer **a small Lucide icon or `6px` colored dot + plain text** instead of stacking heavy colored pills.

## 3. Data Tables & Floating Row Actions (`/examples/tasks` Pattern)
- **Row Actions**: Keep at most **1 `outline` button** (e.g., `Xử lý`) + **1 `ghost-icon` `...` button** per row.
- **Portal DropdownMenu**: Render row overflow menus on `document.body` with `position: fixed` (calculated from `getBoundingClientRect()`, flipping upward near viewport bottom, closing on outside click / `Escape` / scroll) so menus are **never clipped** by `overflow-x: auto` table wrappers.
- **Menu Structure**: Group standard actions (`Xem chi tiết`, `Chấm lại`, `Gửi lại Gmail`, `Mở file`) at the top, add a `1px` separator, and place destructive actions (`Xóa...`) last in red.
- **No Unintended Horizontal Overflow**: Desktop tables must fit cleanly at `1280×800` and `1440×900` without horizontal scrollbars. Allow inline metadata to wrap cleanly (`flex-wrap: wrap`) and use `font-variant-numeric: tabular-nums` for dates, IDs, scores, and salaries.

## 4. Brand Color & Surface Restraint
- Keep surfaces crisp: `#FFFFFF` cards/tables, `#F8FAFC` subtle headers/hover states, `1px solid #E2E8F0` borders, soft layered shadows on popovers.
- Reserve NetViet Orange (`#EE4D2D`) for the **single primary CTA** and **active navigation/tab state**. Use neutral `outline` styling for file links (CV links), avatars, and application codes so rows are calm and scannable.
- Before finalizing any UI fix, visually verify the rendered screen in a live browser (checking layout, alignment, overflow, and open dropdown/modal states).
