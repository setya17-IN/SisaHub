"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, LayoutDashboard, LogOut, Menu, Plus, Recycle, Search, Settings, UserRound, X } from "lucide-react";
import { useState } from "react";
import { ROUTES } from "@/lib/constants/routes";
import { useSession } from "@/lib/auth/session";
import { Avatar } from "@/components/ui/avatar";
import { DropdownMenu } from "@/components/ui/dropdown-menu";
import { IconButton } from "@/components/ui/icon-button";
import { cn } from "@/lib/utils/cn";
import { Container } from "./container";

const mainLinks = [
  { label: "Jelajahi", href: ROUTES.explore },
  { label: "Dicari", href: ROUTES.wanted },
  { label: "Dampak", href: ROUTES.impact },
  { label: "Panduan", href: ROUTES.guide },
] as const;

export function Navbar() {
  const { role, user } = useSession();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const loggedIn = role !== "guest";
  const linkButton = "inline-flex min-h-11 items-center justify-center rounded-sm px-4 text-sm font-medium";
  const primaryCta = "inline-flex min-h-11 items-center justify-center rounded-md border-2 border-ink bg-accent px-4 text-sm font-semibold text-ink shadow-hard transition-[transform,box-shadow] duration-100 hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-hard-lg active:translate-x-1 active:translate-y-1 active:shadow-none focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-focus focus-visible:outline-offset-[3px]";
  const activeLink = "font-semibold text-text underline decoration-ink decoration-2 underline-offset-8";

  return (
    <nav aria-label="Navigasi utama" className="sticky top-0 z-40 border-b border-line bg-canvas">
      <Container className="flex min-h-16 items-center justify-between gap-4">
        <Link href={ROUTES.home} className="inline-flex shrink-0 items-center gap-2 font-heading text-lg font-bold text-ink">
          <span className="inline-flex size-9 items-center justify-center rounded-sm bg-surface">
            <Recycle className="size-5" aria-hidden="true" />
          </span>
          SisaHub
        </Link>

        <div className="hidden items-center gap-1 lg:flex">
          {mainLinks.map((link) => (
            <Link
              key={link.href}
              className={cn("inline-flex min-h-11 items-center rounded-sm px-3 text-sm font-medium", pathname === link.href ? activeLink : "text-text-muted hover:text-text")}
              href={link.href}
            >
              {link.label}
            </Link>
          ))}
        </div>

        <div className="hidden items-center gap-1 lg:flex">
          <Link href={ROUTES.explore} aria-label="Cari material" className="inline-flex size-11 items-center justify-center rounded-sm text-text-muted hover:bg-surface hover:text-text">
            <Search className="size-5" aria-hidden="true" />
          </Link>
          {loggedIn ? (
            <>
              <Link href={ROUTES.dashboard} className={cn("inline-flex min-h-11 items-center rounded-sm px-3 text-sm font-medium", pathname.startsWith("/dashboard") ? activeLink : "text-text-muted hover:text-text")}>
                Dashboard
              </Link>
              <Link className={primaryCta} href={ROUTES.newMaterial}>
                <Plus className="mr-1 size-4" aria-hidden="true" />
                Bagikan material
              </Link>
              <Link href={ROUTES.notifications} aria-label="Notifikasi, 2 belum dibaca" className="relative inline-flex size-11 items-center justify-center rounded-sm text-text-muted hover:bg-surface">
                <Bell className="size-5" aria-hidden="true" />
                <span className="absolute right-2 top-2 size-2 rounded-full bg-danger ring-2 ring-canvas" />
              </Link>
              {role === "admin" && (
                <Link href={ROUTES.admin} className="min-h-11 inline-flex items-center rounded-sm px-2 text-sm font-medium text-text-muted hover:text-text">
                  Admin
                </Link>
              )}
              <DropdownMenu label={user?.name ?? "Akun"}>
                <Link href={ROUTES.dashboard} className="gap-2"><LayoutDashboard className="size-4" aria-hidden="true" />Dashboard</Link>
                <Link href={ROUTES.profile("saya")} className="gap-2"><UserRound className="size-4" aria-hidden="true" />Profil</Link>
                <Link href={ROUTES.settings} className="gap-2"><Settings className="size-4" aria-hidden="true" />Pengaturan</Link>
                <Link href={ROUTES.login} className="gap-2"><LogOut className="size-4" aria-hidden="true" />Keluar (pratinjau)</Link>
              </DropdownMenu>
              <Avatar name={user?.name ?? "Pengguna"} size="sm" />
            </>
          ) : (
            <>
              <Link className={`${linkButton} text-text hover:bg-surface`} href={ROUTES.login}>
                Masuk
              </Link>
              <Link className={primaryCta} href={ROUTES.register}>
                Daftar gratis
              </Link>
            </>
          )}
        </div>

        <IconButton label={mobileOpen ? "Tutup navigasi" : "Buka navigasi"} className="lg:hidden" onClick={() => setMobileOpen((open) => !open)}>
          {mobileOpen ? <X className="size-5" /> : <Menu className="size-5" />}
        </IconButton>
      </Container>

      {mobileOpen && (
        <div className="border-t border-line bg-canvas lg:hidden">
          <Container className="flex flex-col py-3">
            {mainLinks.map((link) => (
              <Link key={link.href} onClick={() => setMobileOpen(false)} className={cn("min-h-11 inline-flex items-center rounded-sm px-2 text-sm font-medium hover:bg-surface", pathname === link.href ? activeLink : "text-text-muted")} href={link.href}>
                {link.label}
              </Link>
            ))}
            {loggedIn ? (
              <>
                <Link onClick={() => setMobileOpen(false)} className="min-h-11 inline-flex items-center rounded-sm px-2 text-sm font-medium text-text-muted hover:bg-surface" href={ROUTES.dashboard}>Dashboard</Link>
                <Link onClick={() => setMobileOpen(false)} className="min-h-11 inline-flex items-center rounded-sm px-2 text-sm font-medium text-text-muted hover:bg-surface" href={ROUTES.notifications}>
                  Notifikasi <span className="ml-2 rounded-sm bg-danger px-2 text-xs font-medium text-ink">2</span>
                </Link>
                {role === "admin" && (
                  <Link onClick={() => setMobileOpen(false)} className="min-h-11 inline-flex items-center rounded-sm px-2 text-sm font-medium text-text-muted hover:bg-surface" href={ROUTES.admin}>Admin</Link>
                )}
                <Link onClick={() => setMobileOpen(false)} className={`${primaryCta} my-2 w-full`} href={ROUTES.newMaterial}>Bagikan material</Link>
                <Link onClick={() => setMobileOpen(false)} className="min-h-11 inline-flex items-center rounded-sm px-2 text-sm text-text-muted hover:bg-surface" href={ROUTES.settings}>Pengaturan</Link>
                <Link onClick={() => setMobileOpen(false)} className="min-h-11 inline-flex items-center rounded-sm px-2 text-sm text-text-muted hover:bg-surface" href={ROUTES.login}>Keluar (pratinjau)</Link>
              </>
            ) : (
              <div className="flex gap-4 py-2">
                <Link onClick={() => setMobileOpen(false)} className={`${linkButton} flex-1 border border-line text-text hover:bg-surface`} href={ROUTES.login}>Masuk</Link>
                <Link onClick={() => setMobileOpen(false)} className={`${primaryCta} flex-1`} href={ROUTES.register}>Daftar</Link>
              </div>
            )}
          </Container>
        </div>
      )}
    </nav>
  );
}
