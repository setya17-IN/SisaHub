import type { ReactNode } from "react";
import { Card } from "./card";
import { cn } from "@/lib/utils/cn";

export function StatCard({
  label,
  value,
  detail,
  icon,
  tone = "primary",
}: {
  label: string;
  value: string;
  detail?: string;
  icon?: ReactNode;
  tone?: "primary" | "accent" | "info" | "success";
}) {
  const tones = {
    primary: "bg-surface text-ink",
    accent: "bg-accent text-ink",
    info: "bg-accent-blue text-ink",
    success: "bg-success text-ink",
  };
  return (
    <Card className="p-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-sm font-medium text-text-muted">{label}</p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-text">{value}</p>
          {detail && <p className="mt-1 text-xs text-text-muted">{detail}</p>}
        </div>
        {icon && <span className={cn("inline-flex size-10 shrink-0 items-center justify-center rounded-sm", tones[tone])}>{icon}</span>}
      </div>
    </Card>
  );
}
