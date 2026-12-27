# SBF training

Theory training for the German boating licences SBF See and SBF Binnen (engine and sail). All 513 official questions by topic, with the answer and a short explanation in German, English or Turkish. Tests are optional and have no clock. The main address is in German, `/en` in English, and `/tr` adds Turkish help to the English page (see `site/lang.js`). Nothing is stored: no accounts, sessions or saved progress.

- `site/` is the finished website. Netlify publishes this folder, with no build step.
- `site/theme.css` holds the colours and type sizes for all pages (light and dark). Change them there, not in the page styles.
- The home page (`#/`) leads to four areas: the basics in 2D (`#/2d`), the simulator (`/sim`), the boats (`#/boat`) and the questions (`#/learn`). `site/area-sim.webp` and `site/area-boats.webp` are pictures of our own simulator and 3D boats.
- `site/basics.js` and `site/basics.css` are the page "Grundlagen in 2D": wind, courses, trim, Wende and Halse seen from above, at `#/2d/wind`, `/kurse`, `/trimm`, `/wende` and `/halse`. Wende and Halse play the steps of `site/sim/data/manoeuvres.json`; `site/basics-film.js` turns those steps into the drawing, so change a command or a step only in that file. Speed, heel and sail angles are simplified. Test: `node --test tests/basics.test.mjs`.
- `site/data/links.json` connects questions, boat parts and simulator lessons. The build script makes it from `content/boat.txt`, `site/sim/data/lessons.json` and the last two columns of `content/topics.txt`, so run it after changing lessons too.
- `site/play.js` holds the exercises to tap and turn, each tied to a question id in `EXERCISES`. The drawings are our own.
- `site/boat.js` and `site/boat.css` are the page "Boats and their parts": `#/boat/jolle` for a boat, `#/boat/jolle/schwert` for one part, `#/boat/vergleich` to compare the boats. The 3D models are in `site/models/`: `createYacht()`, `createJolle()` and `createOpti()` each return the boat, a map from part id to meshes, and `rig.set()` to move boom, sails, rudder and centreboard. The simulator can use the same models.
- `content/boat.txt` holds the boats, part names, explanations, question links, YouTube videos and the comparison table (the line kinds are explained at its top); `content/boat_de.txt` holds the German explanations. To replace a video, change its line there and run the build script.
- `site/vendor/three/` is three.js 0.188.0 (MIT), minified with esbuild 0.25.0. It loads only when a 3D page is opened.
- `content/topics.txt` sorts the questions into topics. `content/help/` holds the English and Turkish help, `content/help_de/` the German help and `content/en/` the English questions and answers, one line per question (`number|question|a|b|c|d`, right answer first, `[1]` for a picture).
- After changing `content/`, run `python3 tools/build.py`.
- To look at it locally: `python3 -m http.server -d site`, then open http://localhost:8000.

Questions, answers and pictures come from [www.elwis.de](https://www.elwis.de) (catalogue of 1 August 2023). Their terms allow reuse if the content stays unchanged, the source is named and the use is not commercial. The fonts are Barlow, under the SIL Open Font License.

The English translation of the questions and the help in all three languages are not official and have not been checked by an instructor.

## Simulator

A 3D sailing trainer on Lake Constance at `/sim` (German), `/en/sim` (English) and `/tr/sim` (English with Turkish help). Lessons, a guided "cold start" of a yacht and free sailing, from an invented training harbour or from Langenargen, Lindau or Konstanz. Wind comes from the lesson, from Open-Meteo or from the person. Wind, sails and motor can be heard (button to mute). No score, no clock, nothing stored.

- `site/sim/` holds the page. Run `tools/build.py` after changing lessons or their question ids: it links the questions to the lessons. `docs/simulator.md` explains the parts and their interfaces.
- Boat values are in `site/sim/data/boats.json`, manoeuvres with their commands in `manoeuvres.json`, lessons in `lessons.json`, right-of-way rules in `traffic.json`. Nothing in them has been confirmed by an instructor yet (`"confirmed": false`).
- Tests: `node --test tests/*.test.mjs` (a few minutes; a scripted helmsman sails every lesson).
- `tools/ports.py` and `tools/terrain.py` rebuild the ports and mountains from open data. Harbour and town data © OpenStreetMap contributors, Overture Maps Foundation (ODbL). Terrain credits are in `site/sim/world.js` and on the page.
- Depths, buoys and the training harbour are invented. Not for navigation.
