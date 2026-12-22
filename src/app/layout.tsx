import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie — SafePlate Food Ordering & MCP Server",
  description:
    "Order food safely from Twiggy Genie or any MCP-capable AI assistant with code-enforced allergen, diet, budget, and confirmation guardrails.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
