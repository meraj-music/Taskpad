<p align="left">
  <img src="logo.png" alt="Taskpad logo" width="110">
</p>

## Taskpad
A one-page focus timer I made because I wanted something quicker than the usual to-do apps. Add tasks, pick a time, press start. Pomodoro mode works on one task, then breaks; Shuffle picks tasks at random so you don't have to decide. Runs in your browser, no sign-up needed: https://meraj-music.github.io/Taskpad/

For the best experience, try the Chromium-based browser extension. Does have a nifty feature up its sleeve. 

## How to use it

1. Type a task and press Enter. Add as many as you like. You can also paste a list, one task per line.
2. Pick a time with the 10, 15, 25, 30 or 40 buttons, or drag the ring (5 to 60 minutes).
3. Press Start.

**Pomodoro** works on the task you've selected. When the time is up you get a short break. Every fourth break is a long one.

**Shuffle** picks a random task, and when the time is up it moves on to the next one. Every task gets a turn before any repeats.

Tick a task to cross it off. You'll get a little confetti and a sound. The buttons in the top right turn sound and dark mode on or off.

**Browser Extension:** Extract "taskpad-extension.zip" (download from repo above) > Enable 'Developer Mode' on "chrome://extensions/" > Select 'Load Unpacked' and choose extracted folder > Save time and get sh*t done!

## Reordering

Drag the dotted handle on the left of a task (it appears when you hover) to reorder the list, or focus the handle and press the Up and Down arrow keys. Finished tasks stay at the bottom.

## Reminders

Click the bell on a task to set a reminder. Pick a day on the calendar and a time from the dropdown, then press Set reminder. When the time comes you get a chime and a message with a Snooze button. Allow browser notifications when asked and you'll also get one if the tab is in the background. Reminders only fire while the page is open, since a website can't run once it's closed. If one came due while you were away, you'll see it the next time you open Taskpad.

## Notes on each task

Every task has a small notepad button on its row. Click it (or double-click the task) to open a popup where you can keep notes for that task.

- Format with **bold**, *italic*, underline and bullet lists, using the buttons on top or Ctrl/Cmd + B, I and U.
- Paste tables from Google Sheets, Excel, Jira or Confluence and they come in clean, with no stray styling. Copy a table back out and it pastes cleanly into Sheets or Jira too.
- Select some text and paste a link (Ctrl/Cmd + V) to turn the text into a hyperlink. Ctrl/Cmd + click a link to open it. The Unlink button removes it.
- Insert a table with the table button. Press Tab to move between cells (Tab in the last cell adds a row). Row and column buttons appear while you are in a table.
- Notes save automatically as you type.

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
- `notes.js` – the notes popup
- `reminders.js` – the reminder popup (calendar and time picker)
