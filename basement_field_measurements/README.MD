# Basement Field Measurements

Tools for recording field measurements of the existing basement and turning them into numbers for the county permit floor plan.

## Files

| File | What it is |
| --- | --- |
| `basement-field-measurements.html` | The app. One self-contained file (the floor plan image is embedded). Works offline in any modern browser. |
| `open-basement-field-measurements.cmd` | Windows launcher. Opens the .html in your default browser. It does nothing else. |

Keep both files in the same folder. The .cmd looks for the .html next to itself. On a Mac, Linux, or phone, skip the .cmd and open the .html directly.

## Using it

Double-click the .cmd (or the .html). Entries save automatically in that browser on that computer.

Tabs:

- **Features**: X/Y of each existing item (column, furnace, water heater, panel, windows, stairs) in inches from corner A, the SW interior corner of the left lobe. X runs east, Y runs north. Optional taped distances from A and B give a cross-check; the Check column flags re-measures and gross differences from the plan.
- **Room walls**: perimeter wall lengths, measured vs the plan estimate. "Insulated ends" says which wall sides the tape ended on, and Concrete = Measured plus the insulation thickness at those ends (the tape stops on the insulation, short of the concrete).
- **Heights**: ceiling, beam, duct and stair headroom, checked against the Douglas County minimums.
- **Insulation**: one field per wall side (W/S/E/N) where you type every probed thickness, comma separated (e.g. `3.25, 3.5, 3 3/8`). "Where probed" is an optional note that is only exported. Averages feed the Concrete columns. A datum setting says whether corner A was set on the insulation surface or the concrete.
- **Settings**: tolerances, county minimums, and plan calibration (pixel origin and inches per pixel).
- **Key**: what every column means.

Floor plan overlay: blue rings are plan estimates, orange dots are your measurements (concrete-corrected), and a line joins each pair. Measured Room walls lengths appear in green at the middle of their wall (ft-in, with inches in brackets); "Wall measurements" hides them. Drag a ring to correct a plan estimate, or press Pin on a feature and click the plan. The dashed red outline shows the calibration. If it doesn't sit on the plan's walls, adjust Settings.

Buttons: **Export CSV** (for spreadsheets), **Export JSON** (full backup), **Import JSON** (restore or move to another computer), **Reset** (erases everything).

## Workflow

1. Measure to the insulation surface everywhere. Don't peel the insulation.
2. Probe 2+ spots per wall side to bare concrete and type them on the Insulation tab, comma separated.
3. Enter wall lengths, then features. Cross-check with taped distances where possible.
4. Export before clearing browser data. Clearing it erases the saved entries.

## Limits

- Data lives in one browser on one machine. It does not sync with the Google/Claude sheet, so use Export/Import to move it.
- On a phone the layout switches to cards with a bottom nav. Some phones block scripts in locally saved HTML files, so host the file if it won't run.
- Plan values are scaled from the listing image (about +/-6 in), not surveyed.