# Basement Planner

A local, browser-based drawing tool for producing basement-finish permit plans (written with the Douglas County, CO *Basement Finishing Requirement Guide* in mind). Nothing leaves your computer: a small PowerShell web server on `localhost` serves the app and saves your projects to a local folder.

## Start it

1. Unzip the folder anywhere (not inside a protected location).
2. Double-click `Start-BasementPlanner.cmd`. It runs `server.ps1` and opens http://localhost:8765 in your browser.
3. Close the console window to stop the server.

Requires Windows PowerShell 5.1+ and a modern browser. No installs, no internet.

> Note: `server.ps1` has not been run on a real Windows machine by its author. If the launcher fails, send the error message.

## Basic workflow

1. **File > New blank project**, then load your floor-plan JPEG as the background (or use the starter project).
2. **Calibrate the scale** with the calibration tool: measure one real dimension in the basement and enter it. Until you do, a warning banner shows and every dimension is only an estimate.
3. **Trace existing conditions** (walls, windows, stairs, furnace, water heater, panel, radon fan, column), then draw **new** work: walls, doors, rooms, fixtures, electrical symbols, furniture.
4. Set the **furring depth** on the Project tab (it starts at 0; about 7.5" if you keep the existing blanket and set 2x4 studs against it) and click *Add / update furring walls* to offset new walls from the concrete.
5. Open the **Checks** tab to see automatic code reminders.
6. **Print / export** the sheets (tabloid 17x11): A2.0 proposed plan, A3.0 furniture layout, E1.0 electrical, M1.0 mechanical, G1.0 general notes.

Items have a status of *existing*, *new* or *demo*, which controls line style on the sheets. Doors and windows attach to walls and move with them.

## Three views: Measure, Draw, Materials

The header switches between three views. All three save into the same project file in `projects/`.

1. **Measure** is the field-measurement tool (it used to be the separate `basement_field_measurements` page). Tape the walls, features, heights and insulation there. When you are done, **Update drawing from measurements** rebuilds the drawing from the measured numbers:
   - foundation walls from the measured concrete lengths (unmeasured walls keep the plan estimate; the north wall sections are checked against the overall width)
   - furnace, water heater, column, panel, radon pipe and windows moved to their measured spots (stairs: run and width only)
   - default ceiling height = lowest measured ceiling minus 1/2" for drywall
   - furring depth = measured insulation + 3 1/2" stud + 1/2" drywall, and the furring walls redrawn
   - the background picture lined up with the Measure view calibration

   Room outlines are not moved; check them against the new walls. Ctrl+Z undoes the whole update.
   `app/field.html` still works on its own (open the file directly, e.g. on a phone); then it stores data in that browser and you move it with Export JSON / Import JSON.
2. **Draw** is the plan editor described above.
3. **Materials** takes off quantities from the drawing (wall runs, drywall faces, ceilings, soffits, doors, windows, devices) and turns them into a shopping list: floating-wall framing (Douglas County's 3" expansion void), insulation (existing blanket, batts, rigid foam, rim joists, sound batts), drywall and finishing, doors and trim, paint, electrical, plumbing fixtures, HVAC and site protection. Every line says how it was figured. The rigid-foam calculator lays boards out wall by wall (vertical or horizontal), reuses offcuts, counts seam and corner tape, and checks the assembly against the county's R-15 ci / R-19 / R-13 + R-5 ci options. Enter your supplier's prices to get a total; download CSV or print a checklist.

   The list is an estimate to shop from, not a guarantee: confirm counts on site, and let your electrician and plumber spec their own rough-in.

## 3D view

**3D view** (header) builds a 3D model from the drawing each time you open it: walls at the framing height with door and window openings (glass in the windows), room floors and names, stairs, fixtures and furniture at typical heights, and soffits / ducts / beams hung at their drop. Each soffit, duct or beam is labelled with its headroom and turns red below the county's 6'-4" minimum; beam and duct heights come from the Measure view's Heights tab when measured. Buttons: Bird's eye, Eye level (stands in the largest finished room at 5'-4"), and "Cut walls at 4 ft" to look into rooms from above. Drag to orbit, right-drag to pan, wheel to zoom. It is a preview only; nothing in it is saved or printed.

three.js r160 is bundled in `app/vendor` (MIT licence in `LICENSE-three.txt`), so it works offline. The 3D view needs the local server (it uses a JavaScript module, which browsers will not load from a plain file).

## Example layouts

File menu > "Example layout 1-7" loads seven finished-basement options (bedroom, two-bedroom, primary suite, no-bedroom, open great room, bath by the water heater, phase-1 no-plumbing). They are for discussion only, not for submittal.

## What the Checks tab covers

Habitable room size (70 SF, 7' minimum), bathroom clearances, panelboard workspace and location, smoke/CO alarm placement, alarm-to-register distance, egress windows in bedrooms, stair basics, scale calibration, and room labeling. It also lists manual checks (mechanical, plumbing, electrical, framing, inspection order).

## Limitations (read these)

- The checks are reminders, not approval. The county reviewer decides.
- It cannot know where your main panel, sewer/ejector, ducts or joists are. Field-verify them.
- Scale comes from the image until you calibrate. Calibrate before trusting any number.
- Structural changes (new egress windows, cutting foundation walls) need an engineer.
- A bedroom added on septic needs County Health Department approval.
- Confirm with the county that your existing R-11 blanket is acceptable and patch any missing sections.

## Files

- `Start-BasementPlanner.cmd`, `server.ps1`: launcher and local server
- `app/`: the web app (`index.html`, `core.js` model and renderer, `ui.js` interface, `field.html` Measure view, `fieldlayout.js` measurements-to-drawing, `materials.js` material calculator, `view3d.js` 3D view, `vendor/` three.js, `default-project.json` starter, `layouts/` examples)
- `projects/`: your saved projects (created on first save; back this folder up)
