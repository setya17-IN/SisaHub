import type { HTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn";
export type CardVariant = "default" | "accent" | "blue" | "pink" | "interactive";
const variants: Record<CardVariant, string> = {
  default: "bg-canvas",
  accent: "bg-accent",
  blue: "bg-accent-blue",
  pink: "bg-accent-pink",
  interactive: "bg-canvas cursor-pointer transition-[transform,box-shadow] duration-100 hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-hard-lg active:translate-x-1 active:translate-y-1 active:shadow-none focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-focus focus-visible:outline-offset-[3px]",
};
export function Card({ className, variant = "default", ...props }: HTMLAttributes<HTMLDivElement> & { variant?: CardVariant }) { return <div className={cn("rounded-md border-2 border-ink bg-canvas p-6 shadow-hard", variants[variant], className)} {...props} />; }
