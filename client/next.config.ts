import type { NextConfig } from "next";

const config: NextConfig = {
  // The Rust Worker will serve these files, so no Next.js server features.
  output: "export",
  devIndicators: false,
  // Lets phones and laptops on the home network use the dev server.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*", "*.local"],
};

export default config;
