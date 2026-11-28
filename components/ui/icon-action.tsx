"use client";

import Link from "next/link";
import clsx from "clsx";
import type { ReactNode } from "react";

/**
 * A row action as an icon.
 *
 * The label never disappears — it moves into `title` and `aria-label`, so a
 * mouse gets a tooltip, a screen reader gets a name, and a keyboard gets a
 * focus ring. The visible column stays one glyph wide, which is what makes a
 * table with four actions per row readable.
 */
export type IconActionTone = "default" | "primary" | "danger";

const BASE =
  "inline-flex h-7 w-7 items-center justify-center rounded transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-navy/25 disabled:cursor-not-allowed disabled:opacity-45";

const TONES: Record<IconActionTone, string> = {
  default: "text-muted hover:bg-[#eef2f8] hover:text-navy",
  primary: "text-navy hover:bg-[#eef2f8]",
  danger: "text-danger hover:bg-danger-soft",
};

export function IconActionButton({
  label,
  tone = "default",
  className,
  children,
  ...rest
}: {
  label: string;
  tone?: IconActionTone;
  children: ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children">) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={clsx(BASE, TONES[tone], className)}
      {...rest}
    >
      {children}
    </button>
  );
}

export function IconActionLink({
  label,
  href,
  tone = "default",
  className,
  children,
}: {
  label: string;
  href: string;
  tone?: IconActionTone;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      title={label}
      aria-label={label}
      className={clsx(BASE, TONES[tone], className)}
    >
      {children}
    </Link>
  );
}
