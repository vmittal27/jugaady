import type { Viewport } from "next";
import { Phone } from "./phone/Phone";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#071277",
};

export default function PhonePage() {
  return <Phone />;
}
