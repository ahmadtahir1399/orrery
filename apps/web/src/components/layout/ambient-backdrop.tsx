/**
 * Ambient light layer for Glass Mode: three soft orbs tinted by the active
 * palette (`--orb-1..3`). Rendered once by the root layout and shown only when
 * `<html data-visual="glass">`; see "Ambient light" in globals.css. Purely
 * decorative, so it is hidden from assistive technology and never interactive.
 */
export function AmbientBackdrop() {
  return (
    <div aria-hidden="true" className="ambient-backdrop">
      <span className="ambient-orb" data-orb="1" />
      <span className="ambient-orb" data-orb="2" />
      <span className="ambient-orb" data-orb="3" />
    </div>
  );
}
