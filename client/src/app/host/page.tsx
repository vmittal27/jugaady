import type { Metadata } from "next";
import { Host } from "./Host";

export const metadata: Metadata = { title: "Juggardy host" };

export default function HostPage() {
  return <Host />;
}
