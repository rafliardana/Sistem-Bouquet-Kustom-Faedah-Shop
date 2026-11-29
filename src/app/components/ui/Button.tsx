import React from "react";
import { cn } from "./utils";

// App pages use primary | neutral | subtle with sizes medium | small.
// The shared shadcn primitives (alert-dialog, calendar, carousel, pagination, sidebar)
// use default | outline | ghost | ... with sizes default | sm | lg | icon via `buttonVariants`.
// Both families map onto the same design tokens.
export type ButtonVariant =
  | "primary"
  | "neutral"
  | "subtle"
  | "default"
  | "outline"
  | "ghost"
  | "secondary"
  | "destructive"
  | "link";

export type ButtonSize = "medium" | "small" | "default" | "sm" | "lg" | "icon";

const BASE =
  "inline-flex items-center justify-center gap-1.5 rounded-corner-full text-label transition-colors";

const VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-brand-primary text-on-brand hover:bg-brand-hover",
  neutral: "bg-surface-bg text-text-primary border border-border-primary hover:bg-surface-hover",
  subtle: "bg-transparent text-text-primary hover:bg-bg-hover",
  default: "bg-brand-primary text-on-brand hover:bg-brand-hover",
  outline: "bg-surface-bg text-text-primary border border-border-primary hover:bg-surface-hover",
  ghost: "bg-transparent text-text-primary hover:bg-bg-hover",
  secondary: "bg-brand-secondary text-brand-primary hover:bg-surface-hover",
  destructive: "bg-destructive text-destructive-foreground hover:opacity-90",
  link: "bg-transparent text-brand-primary underline-offset-4 hover:underline",
};

const SIZE: Record<ButtonSize, string> = {
  medium: "px-4 py-2",
  small: "px-3 py-1.5",
  default: "px-4 py-2",
  sm: "px-3 py-1.5",
  lg: "px-6 py-2.5",
  icon: "size-9 p-0",
};

export function buttonVariants({
  variant,
  size,
  className,
}: { variant?: ButtonVariant | null; size?: ButtonSize | null; className?: string } = {}) {
  return cn(BASE, VARIANT[variant ?? "default"], SIZE[size ?? "default"], className);
}

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  iconStart?: React.ReactNode;
  iconEnd?: React.ReactNode;
}

export function Button({
  variant = "primary",
  size = "medium",
  iconStart,
  iconEnd,
  children,
  disabled,
  className = "",
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled}
      className={[
        BASE,
        VARIANT[variant],
        SIZE[size],
        disabled ? "opacity-40 cursor-not-allowed" : "cursor-pointer",
        className,
      ].join(" ")}
    >
      {iconStart && <span className="flex-shrink-0 flex">{iconStart}</span>}
      {children != null && <span>{children}</span>}
      {iconEnd && <span className="flex-shrink-0 flex">{iconEnd}</span>}
    </button>
  );
}
