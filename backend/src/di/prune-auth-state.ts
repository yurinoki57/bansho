import type { PruneAuthState } from "../application/ports/inbound/prune-auth-state";
import { PruneAuthStateUseCase } from "../application/use_cases/maintenance/prune-auth-state";
import { D1AuthStateUnitOfWork } from "../adapter/outbound/d1/auth-state-unit-of-work";
export function createPruneAuthState(db: D1Database): PruneAuthState {
  return new PruneAuthStateUseCase(new D1AuthStateUnitOfWork(db));
}
