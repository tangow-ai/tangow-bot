import { sameJson } from "@tangow/core";
import { useRef } from "react";

/** The value as the object it was before, for as long as its content stays the same. */
export function useUnchanged<T>(value: T): T {
  const held = useRef(value);
  if (!sameJson(held.current, value)) held.current = value;
  return held.current;
}
