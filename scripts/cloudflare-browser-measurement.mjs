// Paste this reviewed script into DevTools on the approved verification origin.
// It creates no traffic until configure/prepareLogin/run are explicitly invoked.
if (globalThis.banshoMeasurements !== undefined) {
  throw new Error(
    "Measurement driver already exists; do not reset a run implicitly.",
  );
}
globalThis.banshoMeasurements = (() => {
  let origin = "";
  let active = false;
  let stopped = false;
  let selectedKind = "";
  let prepared = false;
  let preparationRequests = 0;
  let userId = "";
  let password = "";
  let proofs = [];
  let sequence = 0;
  const phases = new Set();
  const samples = [];
  const check = () => {
    if (!origin || location.origin !== origin || stopped || active) {
      throw new Error("Wrong context, stopped run or concurrent operation.");
    }
  };
  const report = () => ({
    kind: selectedKind,
    stopped,
    preparationRequests,
    measurementRequests: sequence,
    samples: samples.map((row) => ({ ...row })),
  });
  return Object.freeze({
    configure(expectedOrigin) {
      if (
        origin ||
        typeof expectedOrigin !== "string" ||
        !/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev$/u.test(
          expectedOrigin,
        ) ||
        expectedOrigin !== location.origin
      ) {
        throw new Error("Use the exact approved private Origin once.");
      }
      origin = expectedOrigin;
      return { maximumMeasurementRequests: 21, maximumParallel: 2 };
    },
    async prepareLogin() {
      check();
      if (prepared || selectedKind) {
        throw new Error("Login preparation cannot be repeated.");
      }
      prepared = true;
      selectedKind = "login";
      active = true;
      try {
        userId = document.getElementById("user-id")?.value ?? "";
        password = document.getElementById("password")?.value ?? "";
        if (!userId || !password) {
          throw new Error(
            "Enter fictional verification credentials in the form first.",
          );
        }
        for (let index = 0; index < 21; index++) {
          preparationRequests++;
          const response = await fetch(origin + "/admin/login", {
            credentials: "same-origin",
            redirect: "error",
            cache: "no-store",
            signal: AbortSignal.timeout(15000),
          });
          if (
            response.status !== 200 ||
            !response.headers.get("Content-Type")?.startsWith("text/html")
          ) {
            throw new Error("Fresh login page unavailable.");
          }
          const root = new DOMParser()
            .parseFromString(await response.text(), "text/html")
            .getElementById("root");
          const { requestId, csrfToken } = root?.dataset ?? {};
          if (
            !/^[A-Za-z0-9_-]{43}$/u.test(requestId ?? "") ||
            !/^[A-Za-z0-9_-]{43}$/u.test(csrfToken ?? "") ||
            proofs.some((proof) => proof.requestId === requestId)
          ) {
            throw new Error("Fresh independent proofs unavailable.");
          }
          proofs.push({ requestId, csrfToken });
        }
        return { preparedRequests: proofs.length };
      } catch {
        stopped = true;
        userId = "";
        password = "";
        proofs = [];
        throw new Error(
          "Preparation failed; no automatic retry. Inspect session and entry protection.",
        );
      } finally {
        active = false;
      }
    },
    async run(kind, phase) {
      check();
      if (
        !["login", "kdf"].includes(kind) ||
        !["single", "serial", "parallel"].includes(phase) ||
        phases.has(phase) ||
        phase !== ["single", "serial", "parallel"][phases.size] ||
        (selectedKind && selectedKind !== kind) ||
        (kind === "login" && proofs.length === 0)
      ) {
        throw new Error("Explicit unused phase and prepared context required.");
      }
      selectedKind = kind;
      phases.add(phase);
      active = true;
      const attempt = async () => {
        if (sequence >= 21) {
          throw new Error("Measurement budget exhausted.");
        }
        const number = ++sequence;
        const startedAt = new Date().toISOString();
        const start = performance.now();
        let row;
        try {
          const proof = kind === "login" ? proofs.shift() : undefined;
          if (kind === "login" && !proof) {
            throw new Error("No request proof");
          }
          const response = await fetch(
            origin +
              (kind === "login" ? "/api/admin/login" : "/__verification/kdf"),
            {
              method: kind === "login" ? "POST" : "GET",
              credentials: "same-origin",
              redirect: "error",
              cache: "no-store",
              signal: AbortSignal.timeout(15000),
              ...(kind === "login"
                ? {
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ userId, password, ...proof }),
                  }
                : {}),
            },
          );
          let value;
          if (
            response.headers.get("Content-Type")?.startsWith("application/json")
          ) {
            value = await response.json();
          }
          const keys =
            value !== null && typeof value === "object" && !Array.isArray(value)
              ? Object.keys(value).sort().join(",")
              : "";
          const completed =
            response.status === 200 &&
            (kind === "login"
              ? keys === "next" && value.next === "/admin"
              : keys === "completed,kdfWallMs" &&
                value.completed === true &&
                Number.isFinite(value.kdfWallMs) &&
                value.kdfWallMs >= 0);
          row = {
            kind,
            phase,
            sequence: number,
            startedAt,
            endedAt: new Date().toISOString(),
            status: response.status,
            completed,
            clientWallMs: Math.max(0, performance.now() - start),
            ...(completed && kind === "kdf"
              ? { workerKdfWallMs: value.kdfWallMs }
              : {}),
          };
        } catch {
          row = {
            kind,
            phase,
            sequence: number,
            startedAt,
            endedAt: new Date().toISOString(),
            status: null,
            completed: false,
            clientWallMs: Math.max(0, performance.now() - start),
          };
        }
        samples.push(row);
        return row;
      };
      try {
        if (phase === "parallel") {
          let busyPairs = 0;
          for (let index = 0; index < 5; index++) {
            const pair = await Promise.all([attempt(), attempt()]);
            const busy = pair.filter((row) => row.status === 503).length;
            busyPairs = busy ? busyPairs + 1 : 0;
            if (
              pair.some((row) => !row.completed && row.status !== 503) ||
              busy === 2 ||
              busyPairs >= 2
            ) {
              stopped = true;
              break;
            }
          }
        } else {
          for (let index = 0; index < (phase === "single" ? 1 : 10); index++) {
            if (!(await attempt()).completed) {
              stopped = true;
              break;
            }
          }
        }
        samples.sort((left, right) => left.sequence - right.sequence);
        return report();
      } finally {
        active = false;
      }
    },
    report,
    finish() {
      if (active) {
        throw new Error("Wait for the active phase to finish.");
      }
      stopped = true;
      userId = "";
      password = "";
      proofs = [];
      return report();
    },
  });
})();
