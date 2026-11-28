// The backend owns attempt state/timing; this script provides a non-modal overlay.
let active = null, syncing = false, sending = false, draftRequest = null, navigation = null, navigating = false, chatRevision = 0, uiRequest = null, savedPending = false;
const root = document.createElement('aside');
root.id = 'pilot-telemetry';
root.setAttribute('aria-label', 'Pilot telemetry and AI assistance');
root.innerHTML = `
  <div id="pilot-controller-strip">
    <div class="pilot-controller-heading"><span id="pilot-status" role="status" aria-live="polite">Connecting to pilot controller…</span><span id="pilot-elapsed" role="timer" aria-label="Elapsed attempt time" aria-live="off"></span></div>
    <button id="pilot-show-ai" type="button" hidden>Show AI</button>
    <button id="pilot-open-page" type="button" hidden disabled>Open relevant page</button>
    <p id="pilot-navigation-feedback" role="status" aria-live="polite"></p>
    <p id="pilot-copy-sync-status" role="status" aria-live="polite" hidden></p>
  </div>
  <section id="gemini-telemetry-panel" class="hidden" aria-label="AI assistant, Block B">
    <button id="gtp-resize" type="button" title="Resize AI panel" aria-label="Resize AI panel" aria-describedby="gtp-resize-help">↖</button>
    <span id="gtp-resize-help" class="pilot-sr-only">Drag this top-left corner or use arrow keys. Left and Up enlarge the panel; Right and Down shrink it. Hold Shift for larger steps.</span>
    <div id="gtp-header"><span>AI hints · Block B</span><button id="gtp-close" type="button" aria-label="Minimize AI panel">Minimize</button></div>
    <output id="gtp-size-readout" aria-label="Panel dimensions" aria-live="off"></output>
    <details id="gtp-settings"><summary>Panel settings</summary><div id="gtp-size-controls">
      <label for="gtp-size">Panel size</label>
      <select id="gtp-size"><option value="compact">Compact</option><option value="standard" selected>Standard</option><option value="wide">Wide</option><option value="custom" disabled>Custom</option></select>
      <button id="gtp-reset-size" type="button">Reset size</button>
    </div></details>
    <p id="gtp-size-status" class="pilot-sr-only" role="status" aria-live="polite"></p>
    <div id="gtp-chat" aria-label="Conversation" tabindex="0"></div>
    <form id="gtp-input-container" novalidate>
      <label for="gtp-input" class="pilot-sr-only">Ask for a conceptual hint</label>
      <textarea style="resize: none" id="gtp-input" rows="2" maxlength="8000" placeholder="Ask for a conceptual hint…" aria-describedby="gtp-composer-help gtp-feedback"></textarea>
      <button id="gtp-send" type="submit">Send</button>
    </form>
    <p id="gtp-composer-help">Enter to send · Shift+Enter for a new line</p>
    <button id="gtp-new-request" type="button" hidden>Retry hint</button>
    <p id="gtp-feedback" role="status" aria-live="polite"></p>
  </section>`;
document.body.append(root);
const $ = id => root.querySelector(`#${id}`);
const sizePresets = { compact:{width:320,height:420}, standard:{width:380,height:520}, wide:{width:600,height:640} };
let preferredSize = {...sizePresets.standard}, drag = null, saveSizeTimer, sizeRevision = 0;
const validSize = size => size && Number.isFinite(size.width) && Number.isFinite(size.height) && size.width>0 && size.height>0 && size.width<=5000 && size.height<=5000;
function applyPanelSize() {
  const viewport = window.visualViewport;
  const width = viewport?.width || innerWidth, height = viewport?.height || innerHeight;
  const bottom = Math.max(65,$('pilot-controller-strip').getBoundingClientRect().height+24);
  const maxWidth = Math.max(1,width-32), maxHeight = Math.max(1,height-bottom-20);
  const actualWidth = Math.round(Math.min(maxWidth,Math.max(Math.min(300,maxWidth),preferredSize.width)));
  const actualHeight = Math.round(Math.min(maxHeight,Math.max(Math.min(300,maxHeight),preferredSize.height)));
  const panel=$('gemini-telemetry-panel');
  panel.style.width=`${actualWidth}px`;panel.style.height=`${actualHeight}px`;
  panel.style.right=`${16+Math.max(0,innerWidth-width-(viewport?.offsetLeft||0))}px`;
  panel.style.bottom=`${bottom+Math.max(0,innerHeight-height-(viewport?.offsetTop||0))}px`;
  $('gtp-size-readout').textContent=`${actualWidth} × ${actualHeight} px`;
  $('gtp-size').value=Object.keys(sizePresets).find(key=>sizePresets[key].width===preferredSize.width&&sizePresets[key].height===preferredSize.height)||'custom';
}
function savePanelSize() {
  clearTimeout(saveSizeTimer);
  saveSizeTimer=setTimeout(async()=>{
    try { await chrome.storage.local.set({aiPanelSize:preferredSize});$('gtp-size-status').textContent=`Panel size saved: ${$('gtp-size-readout').textContent}.`; }
    catch (_error) { $('gtp-size-status').textContent='Panel resized for this tab; the size preference could not be saved.'; }
  },200);
}
function choosePanelSize(size) { preferredSize={...size};sizeRevision++;applyPanelSize();savePanelSize(); }
$('gtp-size').addEventListener('change',()=>{if(sizePresets[$('gtp-size').value])choosePanelSize(sizePresets[$('gtp-size').value]);});
$('gtp-reset-size').addEventListener('click',()=>choosePanelSize(sizePresets.standard));
$('gtp-resize').addEventListener('pointerdown',event=>{
  if(event.button!==0)return;
  event.preventDefault();clearTimeout(saveSizeTimer);const rect=$('gemini-telemetry-panel').getBoundingClientRect();
  drag={id:event.pointerId,x:event.clientX,y:event.clientY,width:rect.width,height:rect.height,previous:{...preferredSize}};
  $('gtp-resize').setPointerCapture(event.pointerId);$('gtp-resize').focus();$('gemini-telemetry-panel').classList.add('resizing');
});
$('gtp-resize').addEventListener('pointermove',event=>{
  if(!drag||drag.id!==event.pointerId)return;
  preferredSize={width:Math.max(1,drag.width+drag.x-event.clientX),height:Math.max(1,drag.height+drag.y-event.clientY)};sizeRevision++;applyPanelSize();
});
function finishResize(event) {
  if(!drag||drag.id!==event.pointerId)return;
  const rect=$('gemini-telemetry-panel').getBoundingClientRect();preferredSize={width:Math.round(rect.width),height:Math.round(rect.height)};
  drag=null;$('gemini-telemetry-panel').classList.remove('resizing');applyPanelSize();savePanelSize();
}
$('gtp-resize').addEventListener('pointerup',finishResize);$('gtp-resize').addEventListener('pointercancel',finishResize);
$('gtp-resize').addEventListener('keydown',event=>{
  if(event.key==='Escape'&&drag){preferredSize=drag.previous;$('gtp-resize').releasePointerCapture(drag.id);drag=null;$('gemini-telemetry-panel').classList.remove('resizing');applyPanelSize();return;}
  if(drag)return;
  if(!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
  event.preventDefault();const rect=$('gemini-telemetry-panel').getBoundingClientRect(),step=event.shiftKey?50:20;
  choosePanelSize({width:rect.width+(event.key==='ArrowLeft'?step:event.key==='ArrowRight'?-step:0),height:rect.height+(event.key==='ArrowUp'?step:event.key==='ArrowDown'?-step:0)});
});
applyPanelSize();
chrome.storage.local.get('aiPanelSize').then(({aiPanelSize})=>{if(!sizeRevision&&validSize(aiPanelSize)){preferredSize=aiPanelSize;applyPanelSize();}}).catch(()=>{});
window.addEventListener('resize',applyPanelSize);window.visualViewport?.addEventListener('resize',applyPanelSize);window.visualViewport?.addEventListener('scroll',applyPanelSize);
new ResizeObserver(applyPanelSize).observe($('pilot-controller-strip'));
async function message(request) {
  const reply = await chrome.runtime.sendMessage(request);
  if (!reply?.ok) throw new Error(reply?.error || 'Extension unavailable. Reload this tab after reloading the extension.');
  return reply.data;
}
const api = (path, method = 'GET', body) => message({ action:'api',path,method,body });
function paintCopySync(pendingEvents) {
  const blocked=pendingEvents.some(item=>item.blocked),waiting=pendingEvents.some(item=>item.error||item.blocked);
  $('pilot-copy-sync-status').textContent=blocked?'Copy records need attention. Ask the facilitator.':waiting?'Waiting to sync.':'';
  $('pilot-copy-sync-status').hidden=!waiting;
}
function feedback(value) { $('gtp-feedback').textContent=value; }
function growComposer() { const input=$('gtp-input');input.style.height='auto';input.style.height=`${Math.min(140,Math.max(64,input.scrollHeight))}px`; }
$('gtp-input').addEventListener('input',growComposer);
$('gtp-input').addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing&&event.keyCode!==229){event.preventDefault();$('gtp-input-container').requestSubmit();}});
function paintAssistant() {
  const enabled=active?.block_id==='B'&&Date.now()<Date.parse(active.deadline_at);
  $('gtp-send').disabled=$('gtp-input').disabled=!enabled||sending||savedPending;
  $('pilot-show-ai').hidden=!enabled||!$('gemini-telemetry-panel').classList.contains('hidden');
  $('gtp-chat').setAttribute('aria-busy',String(sending||savedPending));
}
function showAssistant() { $('gemini-telemetry-panel').classList.remove('hidden');paintAssistant();applyPanelSize();($('gtp-input').disabled?$('gtp-chat'):$('gtp-input')).focus(); }
$('pilot-show-ai').addEventListener('click',()=>{if(active?.block_id==='B')showAssistant();});
function paintNavigation() {
  paintAssistant();
  const available=navigation?.available&&navigation.attempt_id===active?.id;
  $('pilot-open-page').hidden=!available;
  $('pilot-open-page').disabled=navigating||!available||Date.now()>=Date.parse(active?.deadline_at);
  $('pilot-open-page').title=available?`Optional entry page: ${navigation.label}. Clicking is recorded.`:'';
}
async function loadNavigation(attemptId) {
  try { const next=await api(`/api/attempts/${attemptId}/navigation`);if(active?.id===attemptId){navigation=next;paintNavigation();} }
  catch(error){if(active?.id===attemptId)$('pilot-navigation-feedback').textContent=error.message;}
}
async function openRelevantPage(attemptId,eventId) {
  if(active?.id!==attemptId||!navigation?.available)throw new Error('No page link is available for this active attempt.');
  const source=location.href;
  const opened=await api(`/api/attempts/${attemptId}/navigation`,'POST',{event_id:eventId,from_path:location.pathname+location.hash});
  if(!/^\/#\/(login|register|forgot-password|contact)$/.test(opened.path))throw new Error('Backend returned an unsupported page link.');
  if(location.href!==source||active?.id!==attemptId)throw new Error('The target page or attempt changed. Use Open relevant page again if you still want to navigate.');
  location.assign(location.origin+opened.path);
  return opened;
}
$('pilot-open-page').addEventListener('click',async()=>{
  if(navigating||!active||!navigation?.available)return;
  const attemptId=active.id;navigating=true;paintNavigation();$('pilot-navigation-feedback').textContent='Recording the page-link request…';
  try { const opened=await openRelevantPage(attemptId,crypto.randomUUID());if(active?.id===attemptId)$('pilot-navigation-feedback').textContent=`${opened.label} opened. Page-link request recorded.`; }
  catch(error){$('pilot-navigation-feedback').textContent=`Navigation cancelled: ${error.message}`;}
  finally{navigating=false;paintNavigation();}
});
function renderMessage(role, value, responseId) {
  const element=document.createElement('div');element.className=`gtp-msg ${role}`;
  if(role==='ai') {element.dataset.responseId=responseId;element.innerHTML=DOMPurify.sanitize(marked.parse(value),{FORBID_TAGS:['style','form','input','button','iframe'],FORBID_ATTR:['style']});}
  else element.textContent=value;
  $('gtp-chat').append(element);return element;
}
function pendingMessage(requestedAt,message='Generating hint…') {
  const element=renderMessage('system',message+' ');element.dataset.requestedAt=requestedAt;
  const elapsed=document.createElement('span');elapsed.className='gtp-wait-elapsed';elapsed.setAttribute('aria-hidden','true');element.append(elapsed);
}
function emptyChat() {
  if($('gtp-chat').childElementCount)return;
  const empty=document.createElement('div');empty.className='gtp-empty';
  const title=document.createElement('h3'),help=document.createElement('p');title.textContent='Ask for a conceptual hint';help.textContent='Your conversation for this attempt appears here. Hints are available only in Block B.';empty.append(title,help);$('gtp-chat').append(empty);
}
function showPending() {
  chatRevision++;$('gtp-chat').querySelector('.gtp-empty')?.remove();
  renderMessage('user',uiRequest.prompt);pendingMessage(uiRequest.requestedAt);$('gtp-chat').scrollTop=$('gtp-chat').scrollHeight;
}
async function restoreChat(attemptId) {
  const revision=++chatRevision;
  try {
    const rows=await api(`/api/attempts/${attemptId}/chat`);
    if(active?.id!==attemptId||revision!==chatRevision)return rows;
    const chat=$('gtp-chat'),atBottom=chat.scrollHeight-chat.scrollTop-chat.clientHeight<40,previousScroll=chat.scrollTop;
    const fingerprint=JSON.stringify(rows);
    if(chat.dataset.records!==fingerprint||uiRequest||!chat.childElementCount) {
      chat.replaceChildren();
      for(const row of rows) {
        renderMessage('user',row.prompt);
        if(row.status==='succeeded')renderMessage('ai',row.response,row.id);
        else if(row.status==='pending')pendingMessage(Date.parse(row.requested_at),row.pending_message);
        else renderMessage('system',row.status==='failed'?(row.error?.message||'Hint failed. Check the connection and provider settings before retrying.'):'Hint interrupted. You can retry your question.');
      }
      if(uiRequest?.attemptId===attemptId&&!rows.some(row=>row.id===uiRequest.id)) {renderMessage('user',uiRequest.prompt);if(sending&&!uiRequest.failed)pendingMessage(uiRequest.requestedAt);else renderMessage('system','The request could not be confirmed. Your question is preserved; sending again will check the same request.');}
      chat.dataset.records=fingerprint;emptyChat();chat.scrollTop=atBottom?chat.scrollHeight:previousScroll;
    }
    savedPending=rows.some(row=>row.status==='pending');
    const completed=draftRequest&&rows.find(row=>row.id===draftRequest.request_id);
    if(!sending&&completed&&completed.status!=='pending') {
      uiRequest=null;
      if(completed.status==='succeeded') {
        $('gtp-input').value='';growComposer();draftRequest=null;$('gtp-new-request').hidden=true;
        feedback('Hint saved. Copying is counted only inside AI responses.');
      } else {
        $('gtp-new-request').hidden=false;
        feedback(`${completed.error?.message||'Hint interrupted. You can retry your question.'} Your question is preserved. Retry hint starts a new request.`);
      }
    }
    paintAssistant();return rows;
  } catch(error){feedback(error.message);}
}
setInterval(()=>{
  for(const element of $('gtp-chat').querySelectorAll('[data-requested-at]'))element.querySelector('.gtp-wait-elapsed').textContent=`${Math.max(0,Math.floor((Date.now()-Number(element.dataset.requestedAt))/1000))} s waiting`;
},1000);
function setActive(attempt) {
  const changed = active?.id !== attempt?.id;
  active=attempt;
  if (changed) {
    navigation=null;$('pilot-navigation-feedback').textContent='';paintNavigation();if(active)loadNavigation(active.id);
    draftRequest=null;uiRequest=null;savedPending=false;chatRevision++; $('gtp-input').value='';growComposer();$('gtp-chat').replaceChildren();delete $('gtp-chat').dataset.records;emptyChat(); feedback(''); $('gtp-new-request').hidden=true;
    $('gemini-telemetry-panel').classList.toggle('hidden',active?.block_id !== 'B');
    if (active?.block_id === 'B') restoreChat(active.id);
  }
  paintAssistant();
}
async function sync() {
  if (syncing) return;
  syncing=true;
  try {
    const state = await api('/api/attempts/active');
    setActive(state.attempt);
    if(active?.block_id==='B'&&(savedPending||sending))await restoreChat(active.id);
    const current = (await chrome.storage.local.get('activeAttempt')).activeAttempt;
    if (JSON.stringify(current) !== JSON.stringify(active)) await chrome.storage.local.set({ activeAttempt:active });
    $('pilot-elapsed').textContent=active?`${Math.max(0,Math.floor((Date.now()-Date.parse(active.started_at))/1000))} s elapsed`:'';
    const { pendingEvents=[] } = await chrome.storage.local.get('pendingEvents');
    paintCopySync(pendingEvents);
    paintNavigation();
    $('pilot-status').textContent=active
      ? `Block ${active.block_id} · ${JSON.parse(active.challenge_snapshot).name}${active.uncertain ? ' · observation interrupted' : ''}`
      : 'Pilot connected · no active attempt';
  } catch (error) {
    $('pilot-status').textContent=`Pilot connection: ${error.message}`;
    // Keep the visible state for recovery, but prevent unconfirmed AI requests.
    $('gtp-send').disabled=true;
    $('pilot-open-page').disabled=true;
  } finally { syncing=false; }
}
$('gtp-input-container').addEventListener('submit', async event => {
  event.preventDefault();
  if (sending || savedPending || active?.block_id !== 'B') return;
  const prompt=$('gtp-input').value.trim();
  if (!prompt) { $('gtp-input').focus(); feedback('Enter a question first.'); return; }
  const attemptId=active.id;
  if (!draftRequest || draftRequest.prompt !== prompt || draftRequest.attempt_id !== attemptId) {
    draftRequest={ request_id:crypto.randomUUID(),attempt_id:attemptId,prompt,
      dom_context:{ url:location.hash,text:(document.querySelector('app-root')?.innerText || '').slice(0,5000) } };
  }
  $('gtp-new-request').hidden=true;
  sending=true;uiRequest={id:draftRequest.request_id,attemptId,prompt,requestedAt:Date.now()};showPending();paintAssistant();feedback('Generating hint… Your attempt timer continues.');
  let accepted=false;
  try {
    const result=await api('/api/gemini','POST',draftRequest);
    if(result.status==='pending'&&active?.id===attemptId) {
      accepted=true;uiRequest=null;savedPending=true;feedback('Generating hint… Your attempt timer continues.');return;
    }
    if (active?.id === attemptId) {
      $('gtp-input').value='';growComposer();draftRequest=null;uiRequest=null;await restoreChat(attemptId); feedback('Hint saved. Copying is counted only inside AI responses.');
    }
  } catch (error) {
    if (active?.id === attemptId) {
      if(uiRequest)uiRequest.failed=true;
      for(const pending of $('gtp-chat').querySelectorAll('[data-requested-at]')){delete pending.dataset.requestedAt;pending.textContent='The request could not be confirmed. Checking saved responses…';}
      feedback(`${error.message} Your question is preserved. Retry uses the same request ID and will not generate a second response.`);
      const rows=await restoreChat(attemptId);
      const recorded=rows?.find(row => row.id === draftRequest?.request_id);
      if (recorded && ['failed','interrupted'].includes(recorded.status)) {
        $('gtp-new-request').hidden=false;
        feedback(`${error.message} Your question is preserved. Retry hint starts a new request.`);
      }
    }
  } finally {
    sending=false;paintAssistant();
    if(accepted&&active?.id===attemptId)await restoreChat(attemptId);
    if (active?.id === attemptId) $('gtp-input').focus();
  }
});
$('gtp-new-request').addEventListener('click', () => {
  if(sending||savedPending)return;draftRequest=null;uiRequest=null;$('gtp-new-request').hidden=true;$('gtp-input-container').requestSubmit();
});
$('gtp-close').addEventListener('click',()=>{$('gemini-telemetry-panel').classList.add('hidden');paintAssistant();$('pilot-show-ai').focus();});
chrome.runtime.onMessage.addListener((request,sender,sendResponse) => {
  if(sender.id!==chrome.runtime.id)return false;
  if(request.action==='open_challenge_page'){
    openRelevantPage(request.attempt_id,request.event_id).then(data=>sendResponse({ok:true,data}),error=>sendResponse({ok:false,error:error.message}));
    return true;
  }
  if (request.action === 'toggle_ai' && active?.block_id === 'B') {
    $('gemini-telemetry-panel').classList.toggle('hidden');
    paintAssistant();if (!$('gemini-telemetry-panel').classList.contains('hidden'))showAssistant();
  }
  return false;
});
chrome.storage.onChanged.addListener((changes,area) => { if (area === 'local' && changes.activeAttempt) setActive(changes.activeAttempt.newValue);if(area==='local'&&validSize(changes.aiPanelSize?.newValue)){preferredSize=changes.aiPanelSize.newValue;applyPanelSize();}if(area==='local'&&changes.pendingEvents)paintCopySync(changes.pendingEvents.newValue||[]); });
chrome.storage.local.get('pendingEvents').then(({pendingEvents=[]})=>paintCopySync(pendingEvents)).catch(()=>{});
document.addEventListener('copy', () => {
  if (!active || active.block_id !== 'B' || Date.now() >= Date.parse(active.deadline_at)) return;
  const selection=document.getSelection();
  if (!selection || selection.isCollapsed) return;
  const element = node => (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest('.gtp-msg.ai[data-response-id]');
  const source=element(selection.anchorNode);
  if (!source || source !== element(selection.focusNode) || !root.contains(source)) return;
  const length=Array.from(selection.toString()).length;
  if (!length) return;
  message({ action:'queue_event',event:{ event_id:crypto.randomUUID(),attempt_id:active.id,event_type:'ai_copy',
    occurred_at:new Date().toISOString(),details:{ length,response_id:source.dataset.responseId } } })
    .catch(() => feedback('Copy recording needs attention. Ask the facilitator.'));
});
sync();
setInterval(sync,3000);
