import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export function getKeyboardOffset(
  layoutHeight: number,
  viewport: Pick<VisualViewport, "height" | "offsetTop"> | null
) {
  if (!viewport) return 0
  return Math.max(0, Math.round(layoutHeight - viewport.height - viewport.offsetTop))
}

export function getRadialOffset(distance: number, angleDegrees: number) {
  const angle = (angleDegrees * Math.PI) / 180
  return {
    x: Math.round(Math.cos(angle) * distance) || 0,
    y: Math.round(-Math.sin(angle) * distance) || 0,
  }
}
