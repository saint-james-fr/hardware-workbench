---
title: Pin trace inspecteur + jack 3,5 mm compile
type: feat
status: active
date: 2026-12-13
---

# Pin trace inspecteur + jack 3,5 mm (compile)

## Overview

Deux livrables couplés au flux **YAML → bredbord** dans `hardware-workbench` :

1. **Fix visuel Clocker** — remplacer la mini-planche `off-J1` / `compile-jack` par une vraie part **jack 3,5 mm** sur le desk.
2. **Traçage patte** — dans l’inspecteur, clic sur une patte → net déclaré + co-pattes + schéma strip/fils léger (comme breadborder, mais intégré à bredbord).

Contexte : [docs/brainstorms/2026-12-13-pin-trace-inspector-brainstorm.md](../brainstorms/2026-12-13-pin-trace-inspector-brainstorm.md).

## Problem Statement / Motivation

- Après import `breadboard-debug`, une **2ᵉ breadboard** flotte à droite : artefact d’`emit` pour J1, pas un vrai montage.
- breadborder offrait **trace réseau** (table + SVG) ; bredbord n’a que surbrillance 3D et niveaux sim sur le diagramme Pins — insuffisant pour debug schéma avant fil.
- Les noms de nets (`VBUS`, `GND`, …) n’existent pas dans `CircuitDoc` natif ; il faut les **persister à l’import compile**.

## Proposed Solution

```mermaid
flowchart TB
  subgraph import [Import YAML]
    YAML[circuits/*.yaml]
    Pipeline[pipeline.compileFromYaml]
    Doc[CircuitDoc + compileMeta]
  end
  subgraph desk [Workbench]
    Store[Store / readDoc]
    Insp[inspector.pinList]
    Trace[ui/pin-trace.ts]
  end
  subgraph engine [engine/compile]
    Bridge[doc-to-layout.ts]
    Extract[lvs/extract.ts]
    Names[nameExtractedNets]
  end
  YAML --> Pipeline --> Doc --> Store
  Store --> Bridge --> Extract
  Doc --> Names
  Extract --> Trace
  Insp -->|click pin| Trace
```

**Approche retenue (brainstorm A)** : métadonnées `compileMeta` dans le doc sauvegardé ; extraction **géométrie-only** identique à LVS ; UI HTML/CSS dans l’inspecteur.

## Technical Considerations

### Jack 3,5 mm

- Nouvelle `PartDef` (`kind: 'jack'` ou réutilisation pattern `button`/2 terminaux) dans [`src/engine/parts.ts`](../../src/engine/parts.ts) : `id: 'jack-3.5mm'`, pattes nommées `tip` / `sleeve` mappées aux indices `pins[]`.
- Modèle 3D dans [`src/view/components.ts`](../../src/view/components.ts) — s’inspirer du barrel jack du module power (géométrie existante ~L1254) pour un jack TRS simplifié.
- [`src/engine/compile/emit/circuit-doc.ts`](../../src/engine/compile/emit/circuit-doc.ts) : `offBoard` → **une** `PartDoc` sur le desk à `offBoard.at` (mm), **sans** board `mini` `off-J1` ; fils YAML vers `J1.tip` / `J1.sleeve` → `HoleRef` sur les trous de la part.
- Retirer `compile-jack` du catalogue emit / tests qui comptent sur la mini-board.
- [`src/ui/about.ts`](../../src/ui/about.ts) + catalogue : entrée jack lisible.

### `compileMeta` et version doc

- Étendre [`CircuitDoc`](../../src/engine/circuit.ts) :

```typescript
export type CompileMeta = {
  source?: string;
  declaredNets: { name: string; pins: string[] }[];
  unconnected?: string[];
};

export interface CircuitDoc {
  version: 1 | 2; // bump DOC_VERSION → 2
  // ...
  compileMeta?: CompileMeta;
}
```

- [`src/engine/document.ts`](../../src/engine/document.ts) : `DOC_VERSION = 2`, `UPGRADES[1]` no-op pour docs v1 ; lecture tolérante de `compileMeta` (validation pins = strings).
- [`emitCircuitDoc`](../../src/engine/compile/emit/circuit-doc.ts) + [`pipeline.ts`](../../src/engine/compile/pipeline.ts) : remplir `compileMeta` depuis le YAML netlist.
- Sauvegarde fichier / autosave : métadonnées conservées.

### Pont `CircuitDoc` → extraction compile

- Nouveau module **`src/engine/compile/analyze/doc-to-layout.ts`** (nom à figer) :
  - Entrée : `CircuitDoc`, board principal `b1` (ou premier bb830).
  - Sortie : structure minimale pour réutiliser [`extract.ts`](../../src/engine/compile/lvs/extract.ts) + mapping `PICO.40` ↔ pin index.
  - Traduction trous : `f30` (bredbord) → `{ kind:'main', col:30, row:'f' }` (inverse de [`emit/holes.ts`](../../src/engine/compile/emit/holes.ts)).
- **Cache** : `Map<string, Extraction>` keyed par hash stable du doc (ou référence store) ; invalidation à chaque `store.update`.

### UI trace (`ui/pin-trace.ts`)

- Porter la logique de [`breadborder/src/viewer/pin-trace-view.ts`](../../../breadborder/src/viewer/pin-trace-view.ts) et [`part-pin-view.ts`](../../../breadborder/src/viewer/part-pin-view.ts) en **DOM** (pas innerHTML massive non échappée — utiliser `el()` comme l’inspecteur).
- Entrées : `pinKey` (`PICO.3`), `Circuit`/layout, `Extraction`, `Map` noms de nets.
- Sortie : bloc sous le fold Pins : badge net, liste co-pattes, strip SVG allégée, fils Dupont du net.
- **v1** : connectique seule (pas de niveaux sim dans le trace — reste sur `.lv` existant dans `pinList`).

### Intégration inspecteur

- [`pinList`](../../src/ui/inspector.ts) (~1115) : aujourd’hui `pointerenter` → `pointCardPins` ; ajouter **`click`** (ou `pointerdown`) → sélection patte active + rendu trace dans un conteneur **`#pin-trace`** sous `pinList` (créé par la carte part).
- État : `Inspector` garde `selectedPinKey: string | null` ; clic autre part / autre composant → reset.
- Couleurs : réutiliser [`layout/net-colors.ts`](../../src/engine/compile/layout/net-colors.ts) / palette breadborder portée.
- Hors `compileMeta` : afficher co-pattes + îlot ; net = `—` ou id court.

### 3D (bredbord existant)

- Conserver `pointCardPins` au survol ; optionnel phase 2 : sur clic trace, étendre surbrillance fils (si API tools le permet) — **hors scope v1** sauf si trivial.

## Implementation Phases

### Phase 1 — Jack 3,5 mm (priorité visuelle)

| Tâche | Fichiers |
| --- | --- |
| PartDef + pinCount + dipFootprint si besoin | `parts.ts`, tests parts |
| Mesh 3D jack | `view/components.ts` |
| Emit offBoard sans mini-board | `emit/circuit-doc.ts`, `catalog/registry.ts` |
| Régénérer `public/circuits/breadboard-debug.breadboard.json` | script compile |
| Test manuel : une seule bb830 + jack au desk | `?desk=breadboard-debug` |

**Done quand** : plus de board `off-J1` dans le JSON emit ; wires vers tip/sleeve valides dans `readDoc`.

### Phase 2 — `compileMeta` + doc v2

| Tâche | Fichiers |
| --- | --- |
| Types + bump version | `circuit.ts`, `document.ts` |
| Remplir à l’emit | `emit/circuit-doc.ts`, `pipeline.ts` |
| `readDoc` accepte v2 | tests `document.test.ts` ou nouveau `compile-meta.test.ts` |

### Phase 3 — Extraction depuis doc + cache

| Tâche | Fichiers |
| --- | --- |
| `doc-to-layout.ts` | `compile/analyze/` |
| Tests round-trip : doc emit debug → pairs GND | `tests/compile-trace.test.ts` |
| Cache service | `ui/pin-trace.ts` ou petit `compile/cache.ts` |

### Phase 4 — UI trace inspecteur

| Tâche | Fichiers |
| --- | --- |
| Module rendu trace | `ui/pin-trace.ts`, `styles.css` (classes `.pin-trace-*`) |
| Hook clic dans `pinList` | `inspector.ts` |
| Mapping pin index ↔ `U1.14` via `PARTS` + pinNames | `inspector.ts` helper |

### Phase 5 — Qualité

| Tâche | Fichiers |
| --- | --- |
| Tests extraction pairs sur breadboard-debug | `tests/compile-trace.test.ts` |
| MAJ `AGENTS.md` (comportement trace) | `AGENTS.md` |
| Vérif non-régression `npm test` + typecheck | CI local |

## Acceptance Criteria

### Jack

- [ ] Import `breadboard-debug.yaml` : **exactement une** planche bb830 visible (+ jack 3D à côté, pas de mini-board).
- [ ] `readDoc` sur JSON emit : 0 note « misplaced part » pour J1.
- [ ] LVS CLI inchangé : `npm run lvs -- circuits/breadboard-debug.yaml` OK.

### Trace inspecteur

- [ ] Sélectionner PICO → clic patte GND → panneau affiche net **GND** et co-pattes incluant `PICO.3`, `U1.7`, etc. (selon debug YAML).
- [ ] Clic patte sur net `CLK1_MCU` : co-pattes et au moins un visuel strip ou fil sur le net.
- [ ] Montage sans `compileMeta` (ex. exemple NAND bredbord) : trace affiche co-pattes sans crash ; net sans nom explicite acceptable.
- [ ] Save to file → reopen : `compileMeta` présent, trace toujours nommé.

### Non-régression

- [ ] Inspecteur 74xx / Nano : diagramme Pins et niveaux sim inchangés.
- [ ] `npm test` et `npm run typecheck` verts.

## Edge Cases (SpecFlow)

- Patte **NC déclarée** mais reliée → message aligné LVS (`nc-relié`), pas une liste vide silencieuse.
- Patte **non posée** (hole manquant) → « non posée » comme breadborder.
- **Jack tip/sleeve** : trace doit résoudre `J1.tip` sans trou grille principale.
- Doc **v1** sans `compileMeta` : pas d’erreur ; mode dégradé.
- **Multi-board** : v1 = board `b1` uniquement ; notes dans AGENTS si second bb830 manuel.

## Success Metrics

- Debug `breadboard-debug` : retrouver en &lt; 10 s le chemin d’un net (ex. `TIP`) depuis une patte sans rouvrir le YAML.
- Plus aucun rapport utilisateur « 2e breadboard bizarre » sur le montage Clocker debug.

## Dependencies & Risks

| Risque | Mitigation |
| --- | --- |
| Double modèle électrique (Connectivity vs compile extract) | Trace utilise **compile extract** ; tests optionnels de cohérence strips+fils |
| `doc-to-layout` incomplet pour parts exotiques | Commencer parts du catalog debug ; étendre au besoin |
| Jack 3D coûteux à modéliser | MVP mesh simple ; itérer texture |
| Bump `DOC_VERSION` | Upgrade identity v1→v2 ; anciens fichiers OK |

## References & Research

### Internal

- Brainstorm : `docs/brainstorms/2026-12-13-pin-trace-inspector-brainstorm.md`
- breadborder trace : `../breadborder/src/viewer/pin-trace-view.ts`, `part-pin-view.ts`, `main.ts` (`setNetHighlight`)
- bredbord Pins UI : `src/ui/inspector.ts` (`pinList`)
- Compile LVS : `src/engine/compile/lvs/`
- Emit actuel jack : `src/engine/compile/emit/circuit-doc.ts` (`off-J1`, `compile-jack`)

### Research decision

Recherche externe **non requise** : patterns établis dans breadborder + inspecteur bredbord ; risque faible (UI locale, pas d’API).

## Documentation Plan

- `AGENTS.md` : section trace + `compileMeta`
- `docs/COMPILE-CONSUMER.md` : mention métadonnées optionnelles dans JSON export

## Suggested Implementation Order

**Jack d’abord** (gêne visuelle immédiate), puis **compileMeta + doc-to-layout**, puis **UI trace**.