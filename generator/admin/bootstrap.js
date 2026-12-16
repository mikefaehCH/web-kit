try {
  await import('./wizard.js?v=20261216-json-download');
} catch {
  document.querySelector('#message').textContent =
    'Wizard konnte nicht geladen werden. Bitte die Verbindung prüfen und die Seite neu laden.';
}
