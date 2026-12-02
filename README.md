# Study Planner

A static, server-less exam-readiness estimator. Enter quiz scores per topic, daily study hours and days until the exam; it allocates your time, estimates readiness, and builds a schedule, charts and a daily checklist.

## Run it
Open `index.html` in a browser (double-click works; no build step, no internet needed). Or serve the folder: `python3 -m http.server` and visit http://localhost:8000.

## Structure
```
index.html        page markup (loads the three scripts below, in this order)
styles.css        all styling (light + dark, responsive, print)
js/engine.js      pure calculation module -> global `Engine`   (loaded 1st)
js/store.js       localStorage wrapper + email check -> `Store` (loaded 2nd)
js/app.js         UI wiring; needs Engine and Store             (loaded 3rd)
tests/            engine.test.js (Node) and browser-test.py (Playwright)
```

## The model (what the code does)
- **Priority** per topic: `raw = 0.6*(100-score)/100 + 0.4*difficulty/5`, floored at 0.05.
- **Urgency**: `k = 1 + min(2, 3/days)`; each raw value is raised to `k`, then shares are normalised to 100 %.
- **Hours per day** = daily hours x share, so per-day hours always add up to your budget.
- **Readiness**: `base = (mean score + difficulty-weighted score)/2`; hours needed per topic `= 4*(1-score)*(0.5+0.5*difficulty)` (difficulty 1-5); `coverage = min(1, available/needed)`; `readiness = base + (100-base)*0.7*coverage`.
- **Weak topic**: score below 60 %.
- Valid ranges: 0.5-16 h/day, 1-365 whole days, up to 30 topics, score 0-100, difficulty 1-5. Invalid input shows a message and never crashes; an invalid single topic is skipped and highlighted.

## Privacy and security
- No server, no network requests (the page's Content-Security-Policy forbids them).
- "Remember this plan" is opt-in and stores data only in this browser's `localStorage` (key `studyplanner.v1`). "Clear saved data" removes it. Stored data is re-validated on load.
- User text is only ever inserted with `textContent` / `.value`, never `innerHTML`.
- "Email draft" only opens your own mail app via a `mailto:` link; addresses containing characters that could alter the link are rejected.

## Tests
```
node tests/engine.test.js                       # calculation + storage unit tests, no dependencies
python3 -m http.server 8765 &                   # then, with Playwright + Chromium installed:
python3 tests/browser-test.py http://localhost:8765/index.html
```
