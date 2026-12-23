/** Fixed program for the own-agent page, run after pageScript in the same script. The key arrives in one answer and is only ever put into the page as text. */
export const ownKeyScript = `
{
  const form = document.querySelector('[data-own-key-form]');
  const made = document.querySelector('[data-own-key-made]');
  const put = (id, text) => { document.getElementById(id).textContent = text; };
  const refusals = {
    forbidden: 'Only an owner can make a key. Your role may have changed.',
    person_proof_required: 'To make a key, open this app from your Business first. That shows it is you.',
    step_up_required: 'To make a key, confirm it is you first. Reload this page and ask for the link.',
    unauthenticated: 'You are signed out. Sign in and try again.',
    name: 'Give the agent a name of at most ' + form.elements.name.maxLength + ' characters.'
  };
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type="submit"]');
    button.disabled = true;
    status.textContent = 'Making the key…';
    try {
      const response = await fetch(form.action, {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json', 'Accept': 'application/json'},
        body: JSON.stringify({name: form.elements.name.value, access: form.elements.access.value, days: Number(form.elements.days.value)})});
      let answer;
      try { answer = await response.json(); } catch { throw new Error('The server returned an unreadable response. Reload to see whether a key was made, and stop it if so.'); }
      if (!response.ok) throw new Error(refusals[answer.field] || refusals[answer.code] || 'Could not make a key (' + (answer.code || response.status) + ').');
      put('key-address', answer.connect.address);
      put('key-token', answer.key.token);
      put('key-claude-code', answer.connect.claude_code);
      put('key-codex', answer.connect.codex);
      const ends = new Date(answer.key.ends_at);
      made.querySelector('[data-key-ends]').textContent = answer.key.name + ' can call until ' + new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit'}).format(ends) + '.';
      status.textContent = '';
      document.querySelector('[data-own-key-make]').hidden = true;
      made.hidden = false;
      document.getElementById('made-title').focus();
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not make a key.';
      status.focus();
      button.disabled = false;
    }
  });
  made.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-own-key-done')) { location.reload(); return; }
    const text = document.getElementById(button.dataset.copy);
    try { await navigator.clipboard.writeText(text.textContent); button.textContent = 'Copied'; }
    catch { getSelection().selectAllChildren(text); button.textContent = 'Selected: copy it yourself'; }
  });
}
`
