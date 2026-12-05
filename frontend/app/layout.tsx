import type { Metadata, Viewport } from "next";
import { Inter, Space_Grotesk } from "next/font/google";
import "./globals.css";
import { Providers } from "./providers";

const inter = Inter({ variable: "--font-inter", subsets: ["latin"] });
const spaceGrotesk = Space_Grotesk({ variable: "--font-space-grotesk", subsets: ["latin"], weight: ["500", "700"] });

export const metadata: Metadata = {
  title: { default: "SisaHub - Sisa material, peluang baru", template: "%s | SisaHub" },
  description:
    "SisaHub menghubungkan pemilik material sisa layak pakai dengan pengrajin, komunitas, dan usaha kecil melalui Smart Matching dan AI Material Scanner.",
  applicationName: "SisaHub",
  keywords: ["material sisa", "waste to worth", "daur ulang", "ekonomi sirkular", "SisaHub"],
  authors: [{ name: "SisaHub" }],
};

export const viewport: Viewport = {
  themeColor: "#FFD84D",
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="id" className={`${inter.variable} ${spaceGrotesk.variable}`}>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
