import type { ReactElement } from "react";
export function Brand(): ReactElement {
  return (
    <div className="brand">
      <span className="mark" aria-hidden="true">
        番
      </span>
      <div className="brand-name">
        番所<small>BANSHO</small>
      </div>
    </div>
  );
}
