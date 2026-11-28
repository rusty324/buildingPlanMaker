# Work in progress: combine field tool + planner, add material calculator

Branch: `claude/eloquent-albattani-x8ynzp` (PR rusty324/buildingPlanMaker#4 also carries the Layers-tab fix).

## Goal (from the user)
1. Combine `basement_field_measurements` and `floorplan drawing tool/BasementPlanner` into one tool;
   the layout should use the field-measurement data.
2. Add a material calculator: recommended list of goods for finishing a basement (insulation, studs,
   drywall ... nails, tape, mud), plus a rigid-foam-board calculator (board count from wall sizes +
   seam tape). Written from the point of view of an experienced Denver-metro basement finisher.

## Design decisions
- The combined app is BasementPlanner (served by server.ps1). Header gets three views:
  Measure (field tool) | Draw (planner) | Materials.
- Field tool is embedded as `app/field.html` in an iframe (same origin). When embedded it reads/writes
  its data through `parent.PBApp.field` instead of localStorage, so field data lives in the project
  JSON (`P.field` = raw field state, `P.fieldCalc` = derived numbers the field page computes:
  concrete wall lengths, concrete feature X/Y, insulation used per side, heights, calibration).
  Standalone use (opened as a file) still works with localStorage.
- Old `basement_field_measurements/` folder is kept for now so the user can Export JSON from it
  (its data is in that file's browser storage) and Import it in the new Measure view. Delete later.
- `app/fieldlayout.js` (DOM-free, `PB.fieldToLayout`) applies measurements to the drawing:
  foundation walls from measured concrete lengths (field coords: origin corner A = SW interior corner,
  x east, y north; planner world: +y down; anchor = existing foundation interior SW corner, else
  background-image calibration), features -> symbols/windows, ceiling default, furring depth.
- `app/materials.js`: takeoff from the drawing + item list with formulas, editable assumptions and
  prices, CSV export; rigid-foam layout with offcut reuse and seam-tape LF.

## Status
(updated as work proceeds)
- [x] field.html bridge (app/field.html, HOST bridge, calcOut)
- [x] view switch in planner (setView, fieldBridge, applyFieldDialog in ui.js)
- [x] fieldlayout.js (tested in node: reproduces traced foundation with no measurements)
- [ ] materials.js
- [ ] tests (node + playwright), README, PR
