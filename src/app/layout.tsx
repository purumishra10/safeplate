import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Twiggy Genie | SafePlate Food Ordering & MCP Server",
  description:
    "Order food with deterministic allergen, diet, budget, and confirmation verification across web chat and Streamable HTTP MCP.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased bg-[#f4efe6] text-[#1c1917]">
        {children}
      </body>
    </html>
  );
}
