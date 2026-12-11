(() => {
  // A script error can occur before the downloader runs. A reload clears the module map.
  const attempt = 'deskway.boot-retries';
  const isEntry = (event) => event.target.id === 'client-entry';
  addEventListener('load', (event) => {
    if (isEntry(event)) sessionStorage.removeItem(attempt);
  }, true);
  addEventListener('error', (event) => {
    if (!isEntry(event)) return;
    const count = Number(sessionStorage.getItem(attempt) || 0);
    if (count < 2) {
      sessionStorage.setItem(attempt, String(count + 1));
      location.reload();
      return;
    }
    const dialog = document.getElementById('client-progress');
    const words = JSON.parse(document.getElementById('client-texts').textContent);
    const lang = localStorage.getItem('deskway.lang');
    const text = words[lang] ?? words.en;
    dialog.querySelector('#client-progress-title').textContent = text['boot.downloadFailed'];
    dialog.querySelector('progress').hidden = dialog.querySelector('output').hidden = true;
    const button = dialog.querySelector('button');
    button.textContent = text['common.retry'];
    button.hidden = false;
    button.onclick = () => {
      sessionStorage.removeItem(attempt);
      location.reload();
    };
    dialog.show();
    button.focus();
  }, true);
})();
