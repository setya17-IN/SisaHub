import type { InputHTMLAttributes } from "react";
import { cn } from "@/lib/utils/cn";
export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) { return <input className={cn("h-10 w-full rounded-sm border border-line bg-canvas px-3 text-text placeholder:text-text-muted focus:border-ink focus:outline-2 focus:outline-solid focus:outline-focus focus:outline-offset-2 disabled:cursor-not-allowed disabled:bg-surface disabled:text-text-muted", className)} {...props} />; }
