/**
 * KrautControl Frontend Bundle Entry Point.
 *
 * Registers all Lovelace strategies (dashboard, view, section) and lightweight
 * lazy-loading custom-element shells for every KrautControl card. Heavy Lit
 * card modules are split into immutable content-hashed chunks loaded on demand.
 */

import "./strategy.ts";
import { registerAllLazyCards } from "./cards/lazy_wrappers.ts";

registerAllLazyCards();
