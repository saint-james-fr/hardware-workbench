---
date: 2026-12-13
topic: pin-trace-inspector
---

# Traçage patte dans l’inspecteur bredbord

## What We're Building

Quand on sélectionne un composant et **clique une patte** dans le panneau Pins (inspecteur à
droite), une zone sous le diagramme affiche :

1. **Net déclaré** (ex. `GND`, `CLK1_MCU`) quand le montage vient d’un import YAML compile ;
2. **Co-pattes** sur le même îlot géométrique (`U1.7`, `Rpd.2`, `PICO.3`…) ;
3. **Chemin visuel léger** : strip de la demi-colonne + fils Dupont concernés (version
   **allégée** de breadborder — pas la copie brute du viewer spike).

Surbrillance 3D existante bredbord (fil / trou) reste en place ; ce panneau est la lecture
**schéma + texte** pour debug avant câblage.

## Contexte observé (2026-12-13)

- Import `breadboard-debug` : rendu global jugé bon ; **2ᵉ planche** = mini-board `off-J1`
  (proxy jack `compile-jack`) mal intégrée — artefact emit, pas bredbord natif.
- breadborder avait `part-pin-view` + `pin-trace-view` (table, SVG strips, jumpers) branchés
  sur **extract + nets déclarés** — à réutiliser comme référence UX, pas comme dette Three.js
  du spike viewer.

## Why This Approach

### Approach A : Inspecteur + métadonnées compile (recommandé)

À l’import YAML, persister dans `CircuitDoc` un bloc optionnel
`compileMeta: { declaredNets, unconnected?, source? }` (ou note structurée versionnée). À la
sélection d’une patte : reconstruire l’extraction depuis le **doc desk** (holes + wires +
pattes), nommer les îlots avec les nets déclarés (même logique que `nameExtractedNets` /
LVS), rendre HTML dans l’inspecteur (`inspector.ts` / `pinList`).

**Pros :** noms VBUS/GND cohérents avec LVS ; marche aussi hors sim ; s’intègre au flux compile.

**Cons :** étendre le format doc (migration douce) ; extraction doc ↔ compile à maintenir.

### Approach B : `Connectivity` bredbord seul

Réutiliser `Connectivity` + afficher seulement les trous du même net numérique, sans noms
YAML.

**Pros :** zéro extension doc.

**Cons :** pas les noms Clocker ; écarte l’objectif « debug schéma ».

### Approach C : Report LVS global seulement

Garder le panneau Compile/LVS sans trace par patte.

**Cons :** ne répond pas à la demande clic patte → détail.

→ **A**, avec UI trace inspirée breadborder **simplifiée** (option utilisateur :
`named_plus_path`).

## Key Decisions

| Décision | Choix |
| --- | --- |
| Emplacement UI | **Inspecteur** — fold Pins existant ; clic patte = sélection + panneau `#pin-trace` sous le diagramme DIP/Pico |
| Source de vérité électrique | **Extraction géométrie** (comme LVS) ; noms affichés = **nets déclarés** si `compileMeta` présent |
| Hors import YAML | Trace par **co-pattes + trous** uniquement ; net affiché = « îlot » ou nom dérivé bredbord si un jour schéma export |
| Schéma strip/fils | Module dédié `ui/pin-trace.ts` (HTML/CSS, pas Three) — porter idées de `pin-trace-view.ts` breadborder, pas le bundle viewer |
| 3D | Conserver `pointCardPins` / highlight bredbord ; synchroniser couleur net avec palette compile |
| Jack / 2ᵉ planche | Remplacer mini-board `off-J1` par **PartDef jack 3,5 mm** (modèle 3D sur le desk, tip/sleeve) ; emit pose la part + fils, plus de 2ᵉ breadboard |

## Succès

- Clic `PICO.GND` → net `GND`, liste des co-pattes attendues du YAML debug, mini strip cohérente.
- Clic patte flottante / NC déclarée → message explicite (aligné codes LVS `nc-relié`, etc.).
- Pas de régression inspecteur chips existants (74xx, Nano).
- Performance : extraction mise en cache par snapshot doc (invalidation sur `store.update`).

## Resolved Questions

- **Stockage nets déclarés :** champ optionnel `compileMeta` dans le `CircuitDoc` sauvegardé
  (survit à Save to file).
- **Simulation :** v1 = connectique seule (nets nommés + co-pattes + strip/fils légers) ; niveaux
  live inchangés sur le diagramme Pins bredbord.
- **Jack J1 :** vrai **jack 3,5 mm** 3D (nouvelle part bredbord), plus de proxy mini-board /
  `compile-jack` résistor.

## Next Steps

1. Plan / impl : PartDef + view jack + emit `offBoard` → part desk (priorité avant polish trace si gêne visuelle).
2. Plan : extension doc + `ui/pin-trace.ts` + hook `pinList` click.
3. Tests : unitaires sur extraction→peers ; test manuel breadboard-debug sur chaque net clé.