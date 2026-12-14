// Step-by-step guide for the automatic Apple Watch sync: one thing per screen, remembers where you stopped.
const SLOT = 'bodyforecast.setup';
const read = () => { try { return JSON.parse(localStorage.getItem(SLOT)) || null; } catch { return null; } };
const ALL = ['active', 'steps', 'distance', 'exercise', 'hr', 'rhr', 'sleep'];
// True when the guide was used in the last hour: the app then reopens on it (iPhone reloads web apps you switch away from).
export function setupRecent() { const s = read(); return !!(s && s.on && Date.now() - s.t < 3600e3); }

const copy = (what, text) => `<button type="button" data-copy="${what}">📋 ${text}</button>`;
const link = (href, text) => `<a class="filebtn primary open" href="${href}" target="_blank" rel="noopener">${text}</a>`;
// Apple's own links into the Shortcuts app.
const app = (path, text) => `<a class="filebtn primary open" href="shortcuts://${path}">${text}</a>`;
const EDIT = app('open-shortcut?name=Watch%20sync', 'Open Watch sync in Shortcuts');
const list = items => `<ol>${items.map(i => `<li>${i}</li>`).join('')}</ol>`;

// Steps in order. `next` = the text on the button that moves on; '' = the step moves on by itself.
function steps(metrics) {
  const S = [];
  const add = (id, part, title, html, next = 'Done, next step') => S.push({ id, part, title, html, next });
  const A = 'Part 1 of 3: your private space', B = 'Part 2 of 3: the Shortcut', C = 'Part 3 of 3: make it automatic';
  add('repo', A, 'Make your private space', `<p>This is where your iPhone leaves the numbers. Only you can see it.</p>
    ${link('https://github.com/new?name=body-forecast-data&visibility=private', 'Open GitHub')}
    ${list(['Sign in if it asks.', 'The name is filled in already: <code>body-forecast-data</code>. Don’t change it.', 'Make sure <b>Private</b> is picked.', 'Tap <b>Create repository</b>, then come back here.'])}`);
  add('key', A, 'Make the key', `<p>The key lets your iPhone and this app open that one space, and nothing else on your GitHub.</p>
    ${link('https://github.com/settings/personal-access-tokens/new?name=body-forecast-watch&expires_in=366&issues=write', 'Open the key page')}
    ${list(['Find <b>Repository access</b> and pick <b>Only select repositories</b>.', 'Pick <b>body-forecast-data</b> in the list.', 'Under <b>Permissions</b>, <b>Issues</b> should say <b>Read and write</b>. If it isn’t there, add it.',
      'Tap <b>Generate token</b>.', '<b>Copy the key right away.</b> GitHub shows it only once. It starts with <code>github_pat_</code>.'])}`, 'I copied the key');
  add('connect', A, 'Connect the app', `<p>Type your GitHub username and paste the key. It stays on this phone.</p>
    <form id="syncForm" autocomplete="off">
      <div class="field"><span>GitHub username</span><input id="syncRepo" autocapitalize="off" autocorrect="off" spellcheck="false"></div>
      <div class="field"><span>Key</span><input id="syncKey" type="password" autocomplete="off" spellcheck="false" placeholder="github_pat_…"></div>
      <button class="primary wide">Connect</button>
    </form>`, '');
  add('pick', B, 'Pick what to track', `<p>Each one is the whole day, from Apple Health. Each adds about a minute to the setup. You can add more later.</p><div id="suPick"></div>
    <p class="hint">Calories are what move your forecast and 3D body. They already include your steps and runs, so the others are shown on the Workouts tab and don’t add calories twice.</p>`, 'Next step');
  add('nike', B, 'Let Nike Run Club share your runs', `<p>If you don’t use Nike Run Club, skip this one.</p>
    ${list(['On your iPhone open <b>Settings</b> → <b>Privacy &amp; Security</b> → <b>Health</b>.', 'Tap <b>Nike Run Club</b>.', 'Turn everything on.'])}
    <p class="hint">If it isn’t in that list, open Nike Run Club once and allow Health in its settings.</p>`);
  add('new', B, 'Start the Shortcut', app('create-shortcut', 'Open a new Shortcut') + list(['Tap the name at the top, choose <b>Rename</b> and call it <code>Watch sync</code>.', 'Tap <b>Done</b> to save it, then come back here.']));
  metrics.forEach((m, i) => {
    const sleep = m.id === 'sleep';
    const text = sleep
      ? ['Tap the empty Text box. Put these <b>five lines</b> in it:<pre class="code">[Health Samples: Start Date]\nsleep\n[Health Samples: End Date]\nstage\n[Health Samples: Value]</pre>']
      : [`Tap the empty Text box. Put these <b>three lines</b> in it:<pre class="code">[Health Samples: Start Date]\n${m.label}\n[Health Samples: Value]</pre>`];
    add('m-' + m.id, B, `Data ${i + 1} of ${metrics.length}: ${m.name}`, `${EDIT}<p>${i ? 'Same three blocks as before, <b>below the last one</b>.' : 'Add three blocks, one under the other.'}</p>
      ${list([`Search for <b>Find Health Samples</b> and add it. Set <b>Type</b> to <b>${m.type}</b>. Add a filter: <b>Start Date</b> is in the last <b>7 days</b>. ${sleep ? 'Leave <b>Group By</b> off.' : 'Set <b>Group By</b> to <b>Day</b>.'}${i ? '' : ' Allow Health if it asks.'}`,
        'Add <b>Text</b> right under it.', ...text,
        `For a line in [ ], pick <b>Health Samples</b> above the keyboard${i ? ' (the newest one)' : ''}, tap it, then choose the word after the colon. For a date, set <b>Date Format</b> to <b>ISO 8601</b>${sleep ? ' and turn <b>ISO 8601 Time</b> on' : ''}.`,
        'Add <b>Add to Variable</b> under the Text. Name the variable <code>all</code>.'])}`);
  });
  add('url', B, 'Add the sender', EDIT + list(['Under everything, add <b>Get Contents of URL</b>.', `Paste this address in it: ${copy('url', 'Copy the address')}`]));
  add('head', B, 'Give it the key', EDIT + list(['On that same block, tap the small arrow to open it.', 'Set <b>Method</b> to <b>PATCH</b>.', `Under <b>Headers</b> tap <b>Add new header</b>. In the left box paste: ${copy('auth', 'Copy “Authorization”')}`, `In the right box paste: ${copy('key', 'Copy the key line')}`]));
  add('body', B, 'Tell it what to send', EDIT + list(['Still on that block, set <b>Request Body</b> to <b>JSON</b>.', 'Tap <b>Add new field</b> → <b>Text</b>.', 'Left box: type <code>body</code> (small letters).', 'Right box: pick the variable <b>all</b>.', 'Tap <b>Done</b>.']));
  add('test', B, 'Try it', `${app('run-shortcut?name=Watch%20sync', 'Run Watch sync')}${list(['Choose <b>Allow</b> or <b>Always Allow</b> every time it asks.', 'Come back here. I’ll check by myself.'])}<div id="suTest" class="result" role="status"></div><button type="button" class="wide" id="suCheck">Check now</button>`, '');
  add('compare', B, 'Is the number right?', `<p id="suYest"></p><p>Open the <b>Fitness</b> app and look at the <b>Move</b> calories for yesterday. Are they about the same?</p>
    <details><summary>My number is too high</summary><p>Your iPhone is counting the Watch and the phone (or Nike) together. In Shortcuts, open Watch sync. In the <b>Active Energy</b> block add a filter: <b>Source</b> is <b>your Apple Watch</b>. Do the same for steps, distance and exercise. Run it again, then tap Check now.</p>
      <p class="hint">If the Source filter makes the numbers disappear, take it off again and tell Claude.</p></details><button type="button" class="wide" id="suCheck">Check now</button>`, 'Yes, about the same');
  add('auto1', C, 'Send it every day', app('', 'Open Shortcuts') + list(['In Shortcuts, tap <b>Automation</b> at the bottom, then <b>+</b>.', 'Pick <b>Time of Day</b>. Choose a time you’re usually <b>on your phone</b>, like 9 PM, and <b>Daily</b>.', 'Pick <b>Run Immediately</b>, then <b>Next</b>.', 'Pick <b>Watch sync</b>.']) + '<p class="hint">Your iPhone may not share Health data while it’s locked. If one day is missed, the next one sends the last 7 days again.</p>');
  add('auto2', C, 'Send it after a run too', `<p>No Nike Run Club? Pick any app you open every day instead.</p>${app('', 'Open Shortcuts')}${list(['In <b>Automation</b>, tap <b>+</b> again.', 'Pick <b>App</b>, then choose <b>Nike Run Club</b>.', 'Tick only <b>Is Closed</b>.', 'Pick <b>Run Immediately</b>, then <b>Next</b>, then <b>Watch sync</b>.'])}`, 'Finish');
  return S;
}

export function makeSetup({ box, bar, WS, check, changed, open, yesterday }) {
  let st = read(), timer = null, drawn = 0;
  const keep = () => { st.t = Date.now(); localStorage.setItem(SLOT, JSON.stringify(st)); };
  const go = id => { st.id = id; keep(); changed(); box.scrollIntoView({ block: 'start' }); };
  async function draw() {
    clearTimeout(timer); const my = ++drawn;
    const W = await WS(), s = W.syncSettings(); if (my !== drawn) return;
    if (!st || !st.on) {
      bar.hidden = true; bar.style.display = 'none';
      box.innerHTML = s ? (st && st.done ? '' : '<p class="hint">Connected.</p>') : '<p>About 20 to 30 minutes, once. The app shows one step at a time and remembers where you stopped.</p><button type="button" class="primary wide" id="suStart">Start the setup</button>';
      if (box.querySelector('#suStart')) box.querySelector('#suStart').onclick = start;
      return;
    }
    const metrics = W.METRICS.filter(m => m.must || st.pick.includes(m.id)), S = steps(metrics);
    let i = Math.max(0, S.findIndex(x => x.id === st.id));
    const conn = S.findIndex(x => x.id === 'connect'); if (i > conn && !s) i = conn;   // the later steps need the connection
    const x = S[i];
    bar.hidden = false; bar.style.display = ''; bar.textContent = `⌚ Watch setup: step ${i + 1} of ${S.length}. Tap to continue`;
    box.innerHTML = `<div class="su"><div class="progress"><div style="width:${((i + 1) / S.length * 100).toFixed(0)}%"></div></div>
      <p class="hint">Step ${i + 1} of ${S.length} · ${x.part}</p><h3>${x.title}</h3>${x.html}
      <div class="nav">${i ? '<button type="button" id="suBack">Back</button>' : ''}${x.next ? `<button type="button" class="primary" id="suNext">${x.next}</button>` : ''}</div>
      <p class="hint">Something looks different or won’t work? Send Claude a screenshot, but never one that shows the key. <button type="button" class="seg" id="suPause">Hide the guide</button></p></div>`;
    const q = id => box.querySelector('#' + id);
    const next = () => { if (st.fix) { st.fix = false; go('test'); } else if (S[i + 1]) go(S[i + 1].id); else { st = { ...st, on: false, done: true }; keep(); changed(); check(); } };
    if (i) q('suBack').onclick = () => { st.fix = false; go(S[i - 1].id); };
    if (x.next) q('suNext').onclick = next;
    q('suPause').onclick = () => { st.on = false; keep(); changed(); };
    box.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
      const old = b.textContent;
      try { await navigator.clipboard.writeText({ url: () => W.shortcutUrl(s), key: () => 'Bearer ' + s.token, auth: () => 'Authorization' }[b.dataset.copy]()); b.textContent = 'Copied ✓'; }
      catch { b.textContent = 'Copy didn’t work, try again'; }
      setTimeout(() => { b.textContent = old; }, 1500);
    });
    if (x.id === 'connect') {
      if (s) { q('syncForm').innerHTML = '<p class="result ok">✅ Connected.</p><button class="primary wide">Next step</button><button type="button" class="wide" id="suRekey">Use a new key</button>'; q('syncForm').onsubmit = e => { e.preventDefault(); next(); };
        q('suRekey').onclick = () => { W.saveSync(null); changed(); }; }
      else q('syncForm').onsubmit = async e => {
        e.preventDefault(); const m = document.getElementById('syncMsg'); m.className = 'result ok'; m.textContent = 'Connecting…';
        try { await W.connect(q('syncRepo').value, q('syncKey').value); m.textContent = '✅ Connected.'; next(); }
        catch (err) { m.className = 'result err'; m.textContent = err.message; m.scrollIntoView({ block: 'center' }); }
      };
    }
    if (x.id === 'pick') {
      q('suPick').innerHTML = W.METRICS.map(m => `<label class="pick"><input type="checkbox" value="${m.id}" ${m.must || st.pick.includes(m.id) ? 'checked' : ''} ${m.must ? 'disabled' : ''}> ${m.name}${m.must ? ' (always on)' : ''}</label>`).join('');
      q('suPick').onchange = () => { st.pick = [...q('suPick').querySelectorAll('input:checked')].map(c => c.value); keep(); };
    }
    if (x.id === 'test') {
      const out = (t, err) => { q('suTest').textContent = t; q('suTest').className = 'result ' + (err ? 'err' : 'ok'); };
      const run = async tell => {
        clearTimeout(timer); if (tell) out('Checking…');
        const got = await check(); if (my !== drawn) return;
        if (got) {
          const miss = metrics.filter(m => !got.res.got.includes(m.id));
          const names = metrics.filter(m => got.res.got.includes(m.id)).map(m => m.name.toLowerCase()).join(', ');
          out(miss.length ? `✅ It works! Got: ${names}. Still missing: ${miss.map(m => m.name.toLowerCase()).join(', ')}.` : `✅ Everything came in: ${names}.`);
          q('suCheck').textContent = 'Check again';
          const nav = box.querySelector('.nav'); nav.querySelectorAll('.x').forEach(b => b.remove());
          if (miss.length) nav.insertAdjacentHTML('beforeend', `<button type="button" class="x" id="suFix">Fix ${miss[0].name.toLowerCase()}</button>`), q('suFix').onclick = () => { st.fix = true; go('m-' + miss[0].id); };
          nav.insertAdjacentHTML('beforeend', '<button type="button" class="primary x" id="suOk">Next step</button>'); q('suOk').onclick = next;
          if (miss.length) timer = setTimeout(run, 6000);
        } else {
          out(got === null ? 'Nothing yet. Run the Shortcut, then come back. If it showed an error, check the last three steps.' : document.getElementById('syncMsg').textContent || 'Checking…', got !== null);
          timer = setTimeout(() => { if (!document.hidden) run(); else timer = setTimeout(run, 6000); }, 6000);
        }
      };
      q('suCheck').onclick = () => run(true); run();
    }
    if (x.id === 'compare') {
      const show = () => { const k = yesterday(); q('suYest').innerHTML = k == null ? 'There are no calories for yesterday yet.' : `The app got <b>${k.toLocaleString()}</b> active calories for yesterday.`; };
      show(); q('suCheck').onclick = async () => { await check(); if (my === drawn) show(); };
    }
  }
  function start() {
    st = { pick: ALL, id: 'repo', ...(st || {}), on: true };
    if (st.done) { st.done = false; st.id = 'pick'; }
    keep(); changed();
  }
  bar.onclick = () => { if (st) keep(); open(); };
  return { draw, start, active: () => !!(st && st.on), reset: () => { st = null; localStorage.removeItem(SLOT); } };
}
