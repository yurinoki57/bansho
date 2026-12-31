import { useState } from "react";
import type { ReactElement } from "react";
import { afterEach, expect, it } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

afterEach(cleanup);

function RuntimeProbe(): ReactElement {
  const [count, setCount] = useState(0);
  return (
    <button
      onClick={() => {
        setCount(count + 1);
      }}
    >
      検査 {count}
    </button>
  );
}

it("runs React state updates through DOM events and keyboard interaction", async () => {
  const user = userEvent.setup();
  render(<RuntimeProbe />);
  await user.tab();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: "検査 1" })).toBe(
    document.activeElement,
  );
  await user.click(screen.getByRole("button"));
  expect(screen.getByRole("button", { name: "検査 2" })).toBeTruthy();
});
