<p align="center">
  <img src="logo.png" alt="Taskpad logo" width="110">
</p>

<h1 align="center">Taskpad</h1>

A one-page focus timer I made because I wanted something quicker than the usual to-do apps. Add tasks, pick a time, press start. Pomodoro mode works on one task, then breaks; Shuffle picks tasks at random so you don't have to decide. Runs in your browser, no sign-up. 

You can also try the extension version if you'd prefer. Just download and "Load unpacked" on any Chromium-based browser.

## How to use it

1. Type a task and press Enter. Add as many as you like. You can also paste a list, one task per line.
2. Pick a time with the 10, 15, 25, 30 or 40 buttons, or drag the ring (5 to 60 minutes).
3. Press Start.

**Pomodoro** works on the task you've selected. When the time is up you get a short break. Every fourth break is a long one.

**Shuffle** picks a random task, and when the time is up it moves on to the next one. Every task gets a turn before any repeats.

Tick a task to cross it off. You'll get a little confetti and a sound. The buttons in the top right turn sound and dark mode on or off.

## Keyboard shortcuts

| Key | What it does |
| --- | --- |
| Space | Start or pause |
| N | New task |
| M | Sound on/off |
| D | Dark mode on/off |

## Your data

Everything is saved in your browser (localStorage). There are no accounts and nothing is sent anywhere. Clearing your browser data clears your tasks.

## Run it

It's plain HTML, CSS and JavaScript, so there's nothing to install or build. Open `index.html` in a browser.

## Put it on GitHub Pages

1. Put `index.html`, `style.css` and `app.js` in the root of a repo.
2. Go to Settings, then Pages.
3. Choose "Deploy from a branch", pick your main branch and `/ (root)`, and save.
4. After a minute it's live at `https://yourname.github.io/your-repo/`.

## Files

- `index.html` – the page
- `logo.png` – the logo
- `favicon.png` – the tab icon
- `style.css` – the look
- `app.js` – the timer, tasks, sounds and confetti
