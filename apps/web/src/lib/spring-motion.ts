/** False where motion is reduced, or `linear()` easing unknown (Safari before 17.2): `animate()` would throw. */
export const canSpring = () =>
  !window.matchMedia("(prefers-reduced-motion: reduce)").matches &&
  CSS.supports("animation-timing-function", "linear(0, 1)");
