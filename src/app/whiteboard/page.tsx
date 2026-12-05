"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** The whiteboard became the canvas; old links land there. */
export default function WhiteboardRedirect() {
  const router = useRouter();
  useEffect(() => router.replace("/canvas"), [router]);
  return null;
}
