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
- `app/`: the web app (`index.html`, `core.js` model and renderer, `ui.js` interface, `default-project.json` starter, `layouts/` examples)
- `projects/`: your saved projects (created on first save; back this folder up)
