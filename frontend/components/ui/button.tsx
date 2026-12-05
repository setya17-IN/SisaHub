import type { ButtonHTMLAttributes } from "react";
import { LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils/cn";
type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "blue" | "ghost" | "danger"; size?: "sm" | "md" | "lg"; loading?: boolean; };
const brutal = "border-2 border-ink shadow-hard hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-hard-lg active:translate-x-1 active:translate-y-1 active:shadow-none";
const variants = {
  primary: cn(brutal, "bg-accent"),
  secondary: cn(brutal, "bg-canvas"),
  blue: cn(brutal, "bg-accent-blue"),
  danger: cn(brutal, "bg-danger"),
  ghost: "text-text hover:bg-surface",
};
const sizes = { sm: "h-8 px-3.5 text-sm", md: "h-10 px-5", lg: "h-12 px-7 text-base" };
export function Button({ className, variant = "primary", size = "md", loading, disabled, children, ...props }: ButtonProps) { return <button className={cn("inline-flex items-center justify-center gap-2 rounded-md font-semibold text-ink transition-[transform,box-shadow] duration-100 focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-focus focus-visible:outline-offset-[3px] disabled:cursor-not-allowed disabled:border-line disabled:bg-surface disabled:text-text-muted disabled:shadow-none disabled:translate-none", variants[variant], sizes[size], className)} disabled={disabled || loading} {...props}>{loading && <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />}{children}</button>; }
