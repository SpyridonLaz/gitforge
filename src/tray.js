'use strict';
// Close-to-tray: what closing the window does, and the tray icon's menu.
// The decisions are plain functions (tested without Electron); main.js wires
// them to the window, the dialog and the Tray.

// Saved in settings.json as `closeBehavior`. Anything else means "ask".
const CLOSE_CHOICES = ['ask', 'tray', 'quit'];

function normalizeChoice(v) {
  return CLOSE_CHOICES.includes(v) ? v : 'ask';
}

// What a click on the window's close button does: 'tray', 'quit' or 'ask'.
// `quitting` is true once the app itself is shutting down (tray Quit, OS
// logoff): then the window just closes.
function closeAction(saved, quitting) {
  if (quitting) return 'quit';
  return normalizeChoice(saved);
}

// The question shown on close.
const PROMPT = {
  type: 'question',
  title: 'GitGoing',
  message: 'Keep GitGoing running in the tray?',
  detail: 'It stays in the system tray, next to the clock, so it opens instantly next time. Click the tray icon to open it; right-click it to quit.',
  buttons: ['Stay in tray', 'Quit', 'Cancel'],
  defaultId: 0,
  cancelId: 2,
  checkboxLabel: 'Remember my choice',
  checkboxChecked: false,
  noLink: true,
};

// Map the dialog's answer to { action: 'tray'|'quit'|'cancel', remember: null|'tray'|'quit' }.
// Cancel (button, Esc, closing the dialog) never saves anything.
function promptResult({ response, checkboxChecked } = {}) {
  const action = response === 0 ? 'tray' : response === 1 ? 'quit' : 'cancel';
  return { action, remember: checkboxChecked && action !== 'cancel' ? action : null };
}

// Tray context menu. `saved` is the current closeBehavior; `on` holds
// callbacks: open(), quit(), setChoice(choice).
function menuTemplate(saved, on) {
  const choice = normalizeChoice(saved);
  const radio = (value, label) => ({ label, type: 'radio', checked: choice === value, click: () => on.setChoice(value) });
  return [
    { label: 'Open GitGoing', click: () => on.open() },
    { type: 'separator' },
    { label: 'When closing the window', submenu: [radio('ask', 'Ask me'), radio('tray', 'Stay in tray'), radio('quit', 'Quit')] },
    { type: 'separator' },
    { label: 'Quit GitGoing', click: () => on.quit() },
  ];
}

module.exports = { CLOSE_CHOICES, normalizeChoice, closeAction, PROMPT, promptResult, menuTemplate };
