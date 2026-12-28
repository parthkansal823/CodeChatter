/** True while an element is on the screen or close to it, for work nobody would see yet, such as drawing diagrams far down a page. */
"use client";

import { useEffect, useRef, useState } from "react";

export function useNearScreen<T extends Element>() {
  const element = useRef<T>(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    const target = element.current;
    if (!target) return;
    let active = true;
    if (typeof IntersectionObserver === "undefined") {
      queueMicrotask(() => { if (active) setNear(true); });
      return () => { active = false; };
    }
    const observer = new IntersectionObserver((entries) => {
      if (active) setNear(entries.some((entry) => entry.isIntersecting));
    }, { rootMargin: "200px" });
    observer.observe(target);
    return () => { active = false; observer.disconnect(); };
  }, []);
  return { element, near };
}
