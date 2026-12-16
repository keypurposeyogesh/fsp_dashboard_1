"use client";

import React from "react";
import Image from "next/image";

export interface LogoProps {
  /** Variant of the logo */
  variant?: "full" | "icon" | "text" | "compact";
  /** Size of the logo */
  size?: "sm" | "md" | "lg" | "xl";
  /** Additional CSS classes */
  className?: string;
  /** Alt text for accessibility */
  alt?: string;
  /** Whether to show brand text alongside icon (for full/text variants) */
  showText?: boolean;
  /** Whether to show "FSP" brand text in compact variant */
  showBrandText?: boolean;
}

/**
 * Official FSP Logo component.
 *
 * The mark is drawn from /public/fsp-icon.png: the square navy tile the
 * browser tab shows, built by scripts/generate-icons.mjs from the official
 * logo. It is used rather than the logo file itself for two reasons. The
 * logo is a wide lockup, so fitting it into a square badge squeezed it to a
 * smudge; and its FSP letters are white, so on a white header it showed only
 * the orange figure with the letters invisible. The tile carries its own
 * background and is square at any size.
 */
export const Logo: React.FC<LogoProps> = ({
  variant = "full",
  size = "md",
  className = "",
  alt = "FSP - Facilitator Support Program",
  showText = true,
  showBrandText = true,
}) => {
  // Size configurations. `icon` is the rendered side of the square tile.
  const sizeConfig = {
    sm: { icon: 34, text: "text-sm", gap: "gap-2.5" },
    md: { icon: 40, text: "text-base", gap: "gap-3" },
    lg: { icon: 48, text: "text-lg", gap: "gap-3" },
    xl: { icon: 60, text: "text-xl", gap: "gap-3.5" },
  };

  const config = sizeConfig[size];

  const brandText = (
    <div className="flex min-w-0 flex-col items-start leading-tight">
      <span className={`font-extrabold tracking-tight text-[var(--foreground)] ${config.text}`}>
        FSP
      </span>
      {showText && (
        <span className="truncate text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--muted)]">
          Facilitator Support
        </span>
      )}
    </div>
  );

  const mark = (
    <Image
      src="/fsp-icon.png"
      alt={alt}
      width={config.icon}
      height={config.icon}
      className="shrink-0 rounded-[22%] shadow-sm"
      priority
      unoptimized
    />
  );

  switch (variant) {
    case "icon":
      return <span className={`inline-flex items-center ${className}`}>{mark}</span>;

    case "text":
      return (
        <div className={`flex items-center ${config.gap} ${className}`}>
          {brandText}
        </div>
      );

    case "compact":
      return (
        <div className={`flex items-center ${config.gap} ${className}`}>
          {mark}
          {showBrandText && (
            <span className="font-extrabold tracking-tight text-[var(--foreground)] text-sm">
              FSP
            </span>
          )}
        </div>
      );

    case "full":
    default:
      return (
        <div className={`flex items-center ${config.gap} ${className}`}>
          {mark}
          {brandText}
        </div>
      );
  }
};

export default Logo;
