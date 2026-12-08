import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "EDTL Ads Workflow",
  description: "Campaign planning, approvals and logs",
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}

