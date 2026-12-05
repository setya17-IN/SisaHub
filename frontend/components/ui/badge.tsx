import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn";
export type BadgeTone = "primary" | "accent" | "info" | "danger" | "neutral" | "rose" | "orange" | "sky" | "slate" | "violet";
const tones: Record<BadgeTone, string> = { primary: "bg-success", accent: "bg-accent", info: "bg-accent-blue", danger: "bg-danger", neutral: "bg-canvas", rose: "bg-accent-pink", orange: "bg-warning", sky: "bg-accent-blue", slate: "bg-surface", violet: "bg-accent-pink" };
export function Badge({ tone = "neutral", className, ...props }: HTMLAttributes<HTMLSpanElement> & { tone?: BadgeTone }) { return <span className={cn("inline-flex min-h-6 items-center rounded-sm border border-line px-2 py-0.5 text-xs font-medium text-ink", tones[tone], className)} {...props} />; }
