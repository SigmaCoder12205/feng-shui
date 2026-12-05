// One motion vocabulary for the whole app.
export const calm = matchMedia('(prefers-reduced-motion: reduce)')
/** Clicks, toggles, pills, buttons: quick with a small overshoot you can feel. */
export const tactile = { type: 'spring', stiffness: 420, damping: 28, mass: 0.8 } as const
/** Views, drawers, popovers, modals: larger moves that settle without wobble. */
export const fluid = { type: 'spring', stiffness: 320, damping: 30, mass: 1 } as const
/** Things leaving go faster than things arriving, so the next thing is never waiting. */
export const exit = { duration: 0.14, ease: [0.4, 0, 1, 1] } as const
