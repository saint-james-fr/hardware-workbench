import {
  formatHole,
  holePosition,
  type BoardOptions,
  type Hole,
  type MainHole,
} from "../board/layout.js";
import { pinHole, type RigidPlacement } from "../layout/parts-types.js";
import type { FlexibleItem } from "../layout/types.js";

const holeKey = (hole: Hole): string => formatHole(hole);

/** Trous déjà pris par une patte ou un connecteur Dupont. */
export class Occupancy {
  readonly #used = new Set<string>();

  has(hole: Hole): boolean {
    return this.#used.has(holeKey(hole));
  }

  claim(hole: Hole, by: string): void {
    const key = holeKey(hole);
    if (this.#used.has(key)) {
      throw new Error(`${by} : trou déjà occupé (${key})`);
    }
    this.#used.add(key);
  }

  claimRigid(placement: RigidPlacement): void {
    for (const pin of placement.def.pins) {
      this.claim(pinHole(placement, pin.id), `${placement.ref}.${pin.id}`);
    }
  }

  claimFlexible(item: FlexibleItem): void {
    this.claim(item.at[0], `${item.ref}.${item.def.leads[0]}`);
    this.claim(item.at[1], `${item.ref}.${item.def.leads[1]}`);
  }

  snapshot(): Set<string> {
    return new Set(this.#used);
  }
}

export const spanMm = (a: MainHole, b: MainHole, board: BoardOptions = {}): number => {
  const pa = holePosition(a, board);
  const pb = holePosition(b, board);
  return Math.hypot(pa.x - pb.x, pa.z - pb.z);
};