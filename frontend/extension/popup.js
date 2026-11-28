const $ = id => document.getElementById(id);
let sessions = [], challenges = [], active = null, busy = false, navigation = null;
async function message(request) {
  const result = await chrome.runtime.sendMessage(request);
  if (!result?.ok) throw Object.assign(new Error(result?.error || 'Extension worker is unavailable. Reload the extension.'), { status: result?.status });
  return result.data;
}
const api = (path, method = 'GET', body) => message({ action: 'api', path, method, body });
function status(text,error=false) { $('status').textContent=text;$('status').classList.toggle('error',error); }
function option(value, label) { const item = document.createElement('option'); item.value = value; item.textContent = label; return item; }
function chooseTasks() {
  const session = sessions.find(s => s.id === Number($('session-select').value));
  const plan = session?.metadata.task_plan?.[$('block-select').value] || [];
  const selected = $('task-id').value;
  $('task-id').replaceChildren(option('', 'Select a challenge'));
  for (const c of challenges) {
    if (session?.metadata.run_type === 'study' && !plan.includes(c.key)) continue;
    const item = option(c.key, `${c.name} · difficulty ${c.difficulty}${c.solved ? ' · already solved' : ''}`);
    item.disabled = c.solved;
    $('task-id').append(item);
  }
  if ([...$('task-id').options].some(o => o.value === selected && !o.disabled)) $('task-id').value = selected;
}
function paintActive() {
  $('task-setup').hidden=!!active;$('active-actions').hidden=!active;$('active-time').hidden=!active;
  $('controller-step').textContent=active?'Active attempt':'Choose a task';
  if(active)$('active-time').textContent=`${Math.max(0,Math.floor((Date.now()-Date.parse(active.started_at))/1000))} s elapsed · deadline ${new Date(active.deadline_at).toLocaleTimeString()}`;
  for (const field of ['session-select','block-select','task-id','familiarity','start-task']) $(field).disabled = busy || !!active;
  $('verify-task').hidden = $('stop-task').hidden = !active;
  $('verify-task').disabled = $('stop-task').disabled = busy;
  $('toggle-ai').hidden = active?.block_id !== 'B';
  $('open-page').hidden = !active;
  $('open-page').disabled = busy || !navigation?.available || navigation.attempt_id !== active?.id;
  $('navigation-help').textContent = !active ? '' : navigation?.attempt_id !== active.id ? 'Checking page-link availability…' : navigation.available ? `Optional entry page: ${navigation.label}. Clicking is recorded in the attempt audit.` : navigation.reason;
  $('active-summary').textContent = active ? `${active.block_id} · ${JSON.parse(active.challenge_snapshot).name} · ${active.uncertain ? 'active · observation interrupted; exclude from analysis' : 'active'}` : 'No active attempt.';
}
async function loadNavigation() {
  const attemptId = active?.id;
  navigation = attemptId ? await api(`/api/attempts/${attemptId}/navigation`) : null;
  if (active?.id !== attemptId) navigation = null;
  paintActive();
}
async function updateQueue() {
  const { pendingEvents = [] } = await chrome.storage.local.get('pendingEvents');
  const blocked=pendingEvents.some(item=>item.blocked),waiting=pendingEvents.some(item=>item.error||item.blocked);
  $('copy-sync-status').textContent=blocked?'Copy records need attention. Ask the facilitator.':waiting?'Waiting to sync.':'';
  $('copy-sync-status').hidden=!waiting;
  $('queue-status').textContent = `${pendingEvents.length} unsent copy events; ${pendingEvents.filter(i => i.blocked).length} need review.${pendingEvents[0]?.error ? ' ' + pendingEvents[0].error : ''}`;
}
async function refresh() {
  const prior = $('session-select').value || String((await chrome.storage.local.get('selectedSession')).selectedSession || '');
  sessions = (await api('/api/sessions')).filter(s => s.metadata.protocol_version === 'pilot-v2');
  challenges = (await api('/api/challenges')).challenges;
  active = (await api('/api/attempts/active')).attempt;
  await chrome.storage.local.set({ activeAttempt: active });
  $('session-select').replaceChildren(option('', 'Select a session'));
  sessions.forEach(s => $('session-select').append(option(s.id, `${s.participant_id} · ${s.metadata.ai_mode === 'demo' ? 'DEMO rehearsal' : s.metadata.run_type} · session ${s.id}`)));
  $('session-select').value = active ? String(active.session_id) : prior;
  if (active) $('block-select').value = active.block_id;
  chooseTasks(); paintActive(); await loadNavigation(); await updateQueue();
  $('pair-form').hidden = true; $('controller').hidden = false;
  status(active?'Attempt active. Completion and timeout are monitored by the backend.':sessions.length?'Connected. Select a session and challenge.':'Connected. Create a session in the dashboard first.');
}
async function action(fn) {
  if (busy) return;
  busy = true; paintActive();
  document.querySelectorAll('button').forEach(b => b.disabled = true);
  try { await fn(); }
  catch (error) {
    status(error.message,true);
    if (error.status === 401) { $('pair-form').hidden = false; $('controller').hidden = true; }
  } finally { busy = false; document.querySelectorAll('button').forEach(b => b.disabled = false); paintActive(); }
}
$('pair-form').addEventListener('submit', event => {
  event.preventDefault();
  action(async () => {
    await message({ action:'pair', token: $('pair-code').value.trim() });
    $('pair-code').value = '';
    await refresh();
  });
});
$('show-code').addEventListener('click', () => {
  const visible = $('pair-code').type === 'password';
  $('pair-code').type = visible ? 'text' : 'password';
  $('show-code').textContent = visible ? 'Hide code' : 'Show code';
  $('show-code').setAttribute('aria-pressed', String(visible));
});
$('refresh').addEventListener('click', () => action(refresh));
$('session-select').addEventListener('change', async () => { await chrome.storage.local.set({ selectedSession: Number($('session-select').value) }); chooseTasks(); });
$('block-select').addEventListener('change', chooseTasks);
$('task-form').addEventListener('submit', event => {
  event.preventDefault();
  action(async () => {
    const sessionId = Number($('session-select').value), task = $('task-id').value;
    if (!sessionId || !task) { (!sessionId ? $('session-select') : $('task-id')).focus(); throw new Error('Select a session and an unsolved challenge.'); }
    const body = { session_id:sessionId, task_id:task, block_id:$('block-select').value, familiarity:$('familiarity').value, notes:$('attempt-notes').value };
    const fingerprint = JSON.stringify(body);
    const { pendingStart } = await chrome.storage.local.get('pendingStart');
    body.attempt_id = pendingStart?.fingerprint === fingerprint ? pendingStart.id : crypto.randomUUID();
    await chrome.storage.local.set({ pendingStart: { id:body.attempt_id,fingerprint } });
    active = await api('/api/attempts','POST',body);
    await chrome.storage.local.set({ activeAttempt:active });
    await chrome.storage.local.remove('pendingStart');
    await loadNavigation();
    status('Attempt saved. Completion and timeout are monitored by the backend.');
  });
});
async function end(outcome) {
  if (!active) return;
  const ended = await api(`/api/attempts/${active.id}/end`,'POST',{ outcome,reason:$('attempt-notes').value });
  active = null;
  await chrome.storage.local.set({ activeAttempt:null });
  await refresh();
  status(`Attempt recorded as ${ended.outcome}. ${ended.reason}`);
}
$('verify-task').addEventListener('click', () => action(() => end('solved')));
$('stop-task').addEventListener('click', () => action(async () => {
  if (!$('attempt-notes').value.trim()) { $('attempt-note-settings').open=true;$('attempt-notes').focus(); throw new Error('Enter a reason before abandoning this attempt.'); }
  await end('abandoned');
}));
$('toggle-ai').addEventListener('click', () => action(async () => {
  const [tab] = await chrome.tabs.query({ active:true,currentWindow:true });
  if (!tab?.id) throw new Error('Open a Juice Shop tab first.');
  await chrome.tabs.sendMessage(tab.id,{ action:'toggle_ai' });
}));
$('open-page').addEventListener('click', () => action(async () => {
  if (!active || !navigation?.available) throw new Error('No page link is available for this attempt.');
  const [tab] = await chrome.tabs.query({ active:true,currentWindow:true });
  if(!tab?.id)throw new Error('Open the local Juice Shop tab first.');
  const reply = await chrome.tabs.sendMessage(tab.id,{ action:'open_challenge_page', attempt_id:active.id, event_id:crypto.randomUUID() });
  if(!reply?.ok)throw new Error(reply?.error||'Open the local Juice Shop tab first.');
  status(`${reply.data.label} opened. The optional page-link request was recorded.`);
}));
$('retry-events').addEventListener('click', () => action(async () => { await message({ action:'retry_events' }); await updateQueue(); status('Queue checked. Unsent events remain available for export.'); }));
$('export-queue').addEventListener('click', () => action(async () => {
  const { pendingEvents = [] } = await chrome.storage.local.get('pendingEvents');
  const url = URL.createObjectURL(new Blob([JSON.stringify(pendingEvents,null,2)],{type:'application/json'}));
  const a = document.createElement('a'); a.href=url; a.download='unsent-copy-events.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
}));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.activeAttempt) { const changed=active?.id!==changes.activeAttempt.newValue?.id;active=changes.activeAttempt.newValue;paintActive();if(changed)loadNavigation().catch(error=>status(error.message,true)); }
  if (area === 'local' && changes.pendingEvents) updateQueue();
});
// Enable actions only after all event handlers have been connected.
document.querySelectorAll('button[type=button]').forEach(button => button.disabled=false);
paintActive();
updateQueue().catch(()=>{});
refresh().catch(async error => {
  const token=(await chrome.storage.session.get('accessToken')).accessToken;
  status(token?error.message:'Copy the dashboard pairing code to connect.',!!token);
  $('pair-form').hidden=!!token&&error.status!==401;$('controller').hidden=!$('pair-form').hidden;
  if(!token)$('pair-code').focus();
});

setInterval(()=>{if(active)paintActive();},1000);
let refreshingActive=false;
setInterval(async()=>{
  if(!active||busy||refreshingActive)return;
  refreshingActive=true;
  try {
    const state=await api('/api/attempts/active');
    if(state.attempt?.id!==active?.id)await refresh();
    else {active=state.attempt;paintActive();}
  } catch(error){status(error.message,true);if(error.status===401){$('pair-form').hidden=false;$('controller').hidden=true;}}
  finally{refreshingActive=false;}
},5000);
