"use client";

import {
  Ban,
  Check,
  Copy,
  Download,
  Eye,
  Pause,
  PencilLine,
  Play,
  RotateCcw,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";

/**
 * One vocabulary of row actions, drawn as icons.
 *
 * A table row has room for an action, not for a sentence: "Reactivate" next to
 * "Suspend" next to "Delete" turns the last column into a paragraph. Every row
 * action is an icon here, with its name in `title` and `aria-label` so the
 * meaning is still there for anyone who needs it — on hover, in a screen
 * reader, or on a keyboard focus ring.
 *
 * The names are a fixed list rather than free-form components so a server
 * component can name an action in a `RowAction` without passing a React element
 * across the RSC boundary.
 */
const ICONS = {
  view: Eye,
  edit: PencilLine,
  delete: Trash2,
  suspend: Ban,
  activate: RotateCcw,
  pause: Pause,
  resume: Play,
  run: Play,
  download: Download,
  upload: Upload,
  copy: Copy,
  approve: Check,
  reject: X,
} satisfies Record<string, LucideIcon>;

export type ActionIconName = keyof typeof ICONS;

export function ActionIcon({ name, className }: { name: ActionIconName; className?: string }) {
  const Icon = ICONS[name];
  return <Icon className={className ?? "h-3.5 w-3.5"} aria-hidden />;
}
