import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource/anton/400.css";
import "@fontsource/league-gothic/400.css";
import "@fontsource/libre-baskerville/700.css";
import "./fonts.css";
import "./globals.css";

export const metadata: Metadata = { title: "Juggardy" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
