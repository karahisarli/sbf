# SBF training

Theory training for the German boating licences SBF See and SBF Binnen (engine and sail). All 513 official questions by topic, with the answer and short help in English and Turkish. Tests are optional and have no clock. Turkish help shows only at `/tr`; the main address shows English. Nothing is stored: no accounts, sessions or saved progress.

- `site/` is the finished website. Netlify publishes this folder, with no build step.
- `site/play.js` holds the exercises to tap and turn, each tied to a question id in `EXERCISES`. The drawings are our own.
- `content/topics.txt` sorts the questions into topics. `content/help/` holds the English and Turkish help, one line per question.
- After changing `content/`, run `python3 tools/build.py`.
- To look at it locally: `python3 -m http.server -d site`, then open http://localhost:8000.

Questions, answers and pictures come from [www.elwis.de](https://www.elwis.de) (catalogue of 1 August 2023). Their terms allow reuse if the content stays unchanged, the source is named and the use is not commercial. The fonts are Barlow, under the SIL Open Font License.

The English and Turkish help is not official and has not been checked by an instructor.
