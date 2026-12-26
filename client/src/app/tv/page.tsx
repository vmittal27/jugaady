import type { Metadata } from "next";
import { Tv } from "./Tv";

export const metadata: Metadata = { title: "Juggardy TV" };

export default function TvPage() {
  return <Tv />;
}
