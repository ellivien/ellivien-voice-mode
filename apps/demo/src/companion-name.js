export const defaultCompanionName = 'Aster';
const storageKey = 'ellivien-demo-companion-name';

function cleanName(value) {
  const name = (value ?? '').trim().replace(/\s+/gu, ' ');
  return Array.from(name).slice(0, 64).join('');
}

export function mountCompanionName({ onChange }) {
  const dialog = document.getElementById('companion-name-dialog');
  const input = document.getElementById('companion-name-input');
  const skip = document.getElementById('companion-name-skip');
  const edit = document.getElementById('companion-name-edit');
  let name = '';
  try { name = cleanName(localStorage.getItem(storageKey)); } catch { /* Use the page session. */ }
  let firstVisit = !name;
  let returnFocus;
  name ||= defaultCompanionName;
  onChange(name);

  function open(opener) {
    returnFocus = opener;
    input.value = firstVisit ? '' : name;
    skip.textContent = firstVisit ? 'Use Aster' : 'Cancel';
    dialog.showModal();
    input.focus();
  }

  function save(value) {
    name = cleanName(value) || defaultCompanionName;
    try { localStorage.setItem(storageKey, name); } catch { /* Keep the name for this visit. */ }
    firstVisit = false;
    onChange(name);
  }

  function dismiss() {
    if (firstVisit) save(defaultCompanionName);
    dialog.close();
    returnFocus?.focus({ preventScroll: true });
  }

  edit.addEventListener('click', () => open(edit));
  skip.addEventListener('click', dismiss);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dismiss();
  });
  document.getElementById('companion-name-form').addEventListener('submit', (event) => {
    event.preventDefault();
    save(input.value);
    dismiss();
  });
  if (firstVisit) open(document.activeElement);
}
