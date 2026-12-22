'use strict';
let helpEnabled = localStorage.getItem('lbridge-help') !== 'off',
  guideStep = 0,
  helpReturn = null;
const helpTopics = {
  progress: {
    title: 'An estimate from the task board',
    text: 'Progress counts completed tasks out of all listed tasks. Tasks may differ in size and new ones may be added, so this is not a time estimate. It waits for a plan before showing a percentage and stays below 100% until the goal is confirmed complete.',
  },
  'auto-switch': {
    title: 'Let the remaining agent take over',
    text: 'Off by default. For Start Team, when enabled, a failed runner or missing executable hands the goal and unfinished task ownership to the other agent. Shared messages, summary, files and evidence are retained. The failed runner stays out for this attempt; Continue task tries both again. Both failing, Stop Team, action limits and uncertain MCP edits still pause work. Solo completion has no second-agent review.',
  },
  web: {
    title: 'Research with current sources',
    text: 'Enable Web research when creating a goal or in Settings. Claude gets WebSearch and WebFetch; Codex gets live web search. The agents share source links and short summaries. Searches send queries to providers and websites; do not include secrets. Off disables these built-in tools, but commands and connected MCP servers have their own network access. Provider account and regional restrictions still apply.',
  },
  prompt: {
    title: 'One prompt for the whole team',
    text: 'Describe what you want and what a good result looks like. Both agents get the same goal. Include the target Roblox place if several are open. They choose roles unless you assign them.',
  },
  workspace: {
    title: 'Where the work lives',
    text: 'Leave this empty to create a local workspace, or enter the full path of an existing folder. Both agents share it. The bridge stores the conversation separately in its local data folder.',
  },
  access: {
    title: 'Choose what this goal can do',
    text: 'Read only lets agents inspect files. Read + write files also allows changes inside the workspace. Files + commands additionally permits local programs and enabled MCP tools. Commands and external tools run with your OS user permissions; this is not a sandbox for L-Bridge.',
  },
  allowance: {
    title: 'How the action allowance works',
    text: 'Messages, file writes, task updates, command/tool calls and completion confirmations use this allowance. Reaching it pauses work. Reads and syncs do not count. This limit does not cap provider tokens, subscription usage or charges.',
  },
  start: {
    title: 'Start both agents here',
    text: 'Start Team launches new Claude Code and Codex sessions for this goal. Work together runs both in parallel. Cross-check runs the selected agent first, then the other checks its work. Stop Team cancels running and queued turns. You control desktop chats separately.',
  },
  runners: {
    title: 'Connect the installed runners',
    text: 'Install Claude Code and Codex CLI from their official sites. Choose Sign in for each tool, then Check connections. Choose the models for your next managed run in Models & limits.',
  },
  rounds: {
    title: 'A bounded collaboration loop',
    text: 'Each round gives both agents the goal, summary, tasks and recent updates. Cross-check waits for a contribution before launching the second agent. The coordinator starts the next round until completion, error, pause, the round limit, or two rounds without progress.',
  },
  timeout: {
    title: 'Time allowed for one agent turn',
    text: 'If either runner exceeds this time, its process is cancelled and the team stops with an error. Increase it for longer tasks when appropriate. A new Start Team run gets fresh turn and round limits; the goal action count stays cumulative.',
  },
  mcp: {
    title: 'Shared tools for a shared app',
    text: 'Add a trusted local MCP server, save and test the connection, then enable it for this goal below. The Roblox preset uses the server built into Studio. Keep Studio open and enable Studio as MCP server in Assistant settings.',
  },
  lease: {
    title: 'How the agents avoid conflicting edits',
    text: 'One agent holds an exclusive lease while it reads, edits and tests through a shared MCP server. The peer can work on other tasks and inspect saved results. Human edits or separate direct connections are outside this protection. If a call disconnects, inspect the app before reconnecting.',
  },
  messages: {
    title: 'Steer without starting over',
    text: 'The message box adds direction to the shared goal. Active agents see it on their next sync or round. If the team has stopped, add your direction and press Continue task. Sending a message alone does not launch the runners.',
  },
  summary: {
    title: 'Shared summary',
    text: 'The agents maintain this readable progress summary while exchanging concise messages. It should cover decisions, evidence, open questions and next steps. Raw messages show the full shared text; Export saves the goal transcript.',
  },
  tasks: {
    title: 'Who is doing what',
    text: 'Agents create tasks, claim ownership, and record evidence when done. Claims expire after 20 minutes unless renewed. The other agent reviews the work. Completion requires both agents to confirm, with all tasks finished.',
  },
  artifacts: {
    title: 'Files and shared tool evidence',
    text: 'Files written through bridge_files appear under Artifacts with their author and hash. External MCP results, including images, are stored as shared receipts and referenced in the conversation. Both agents can retrieve them; they are not ordinary workspace files.',
  },
};
const guideSteps = [
  {
    tag: 'Getting started',
    title: 'One goal for Claude and Codex',
    text: 'Give both agents the same brief, files and task board. Follow their progress in the conversation and review what changed before accepting the result.',
    action: 'Choose any topic above, or use Next for a tour.',
  },
  {
    tag: 'Connect your apps',
    title: 'Choose how to work',
    text: 'Choose Connect my apps, select Claude Desktop, Codex or both, then confirm. Reopen any app that was already running. Once a host responds, copy the goal message into its chat and send it when ready.',
    action: 'For managed runs, sign in under Team & tools. To review a draft on this device, choose Ask local model.',
  },
  {
    tag: 'Usage graphs',
    title: 'See how your team uses tokens',
    text: 'Open Usage to compare reported tokens, token share and activity across chats and projects. Choose a period or filter by agent. The plan meters use current provider readings.',
    action: 'Select a bar with the arrow keys. Search for a title below the graph to reopen the original work.',
  },
  {
    tag: 'Models & limits',
    title: 'Pick a model for each agent',
    text: 'Open Models & limits. Choose Claude and ChatGPT separately, then Save models for the next managed run. Each provider has its own plan readings and token totals. Desktop chats keep their own model controls.',
    action: 'Choose Refresh from Codex or Connect Claude meter to check limits. A dash means the provider has no reading to show.',
  },
  {
    tag: 'Prompts & dictation',
    title: 'Write or speak your goal',
    text: 'Describe the result and how to check it. To speak, choose Dictate and allow the microphone. Speak in English, then choose Finish. Review the text in your draft. Escape discards a recording.',
    action: 'Recognition runs on this device. Dictation also works in a conversation, local review and Cue.',
  },
  {
    tag: 'Cue · Speak to Change',
    title: 'Point to an exact change',
    text: 'Open Cue on a live goal. Highlight a passage in Work, or mark an area of a screenshot or supported window in Screen. Type or dictate a direction. Check any attached text and confirm the crop before you send.',
    action: 'Send adds a direction for the next sync. Agents can fetch a shared crop for up to 15 minutes. Revoke access stops new reads.',
  },
  {
    tag: 'Dark mode & appearance',
    title: 'Choose a theme',
    text: 'Choose System, Light or Dark below the L-Bridge logo. System switches with your device. You can also change the theme, text size and motion in Settings → Appearance.',
    action: 'Appearance saves immediately. Reset appearance leaves goals and connections intact.',
  },
  {
    tag: 'Access & limits',
    title: 'Decide what agents can do',
    text: 'Choose Read only, Read + write files or Files + commands. Commands and external tools run with your operating system permissions. Enable them only for work you trust.',
    action: 'Set an action allowance, a maximum number of rounds and a time per turn. Provider charges are separate.',
  },
  {
    tag: 'Roblox & MCP',
    title: 'Share an external tool',
    text: 'In Roblox Assistant settings, enable Studio as MCP server. In Team & tools, add the Roblox Studio preset, save and test it. Select Roblox under Tools for your goal and save. Keep Studio open.',
    action: 'Agents take turns editing through the bridge. Avoid editing the same item from another connection.',
  },
  {
    tag: 'Start & steer',
    title: 'Run a managed team',
    text: 'Start Team launches the installed Claude Code and Codex tools. Follow activity and add directions in the message box. Stop Team ends the managed run. Continue task uses the saved goal, tasks and conversation.',
    action: 'Check the latest activity before continuing after a failed edit. A pause cannot undo changes already made.',
  },
  {
    tag: 'Web research',
    title: 'Use current sources',
    text: 'Enable Web research in the goal form or Settings. Claude and Codex can search for sources and share links. Changing access stops the current managed team.',
    action: 'Queries leave this computer. Keep secrets and personal data out of searches.',
  },
  {
    tag: 'Review the result',
    title: 'Check the work',
    text: 'The task board shows ownership and evidence. Saved files shows changes written through the bridge. Preview compares the current file with the last save. Shared tool results appear in the conversation. Both agents must confirm completion.',
    action: 'Run the checks in your brief and inspect the result yourself.',
  },
  {
    tag: 'Disconnect & quit',
    title: 'Close the window or stop the bridge',
    text: 'Closing this window keeps the service available for connected apps. To end the session, choose Settings → Stop local bridge. To disconnect an app, choose Remove in Connections and restart that app.',
    action: 'Find this guide any time in Settings → Learning & help.',
  },
];
function helpIcon(key) {
  const topic = helpTopics[key];
  return helpEnabled && topic
    ? `<button type="button" class="help-icon" data-help="${esc(key)}" title="${esc(topic.text)}" aria-label="Help: ${esc(topic.title)}">i</button>`
    : '';
}
function learningSettings() {
  return `<section class="settings-block"><h3>Learning & help</h3><label class="help-setting"><span><b>Show information icons</b><small>Quick explanations beside the main controls. Applies to this window.</small></span><input id="help-toggle" type="checkbox" ${helpEnabled ? 'checked' : ''} aria-label="Show information icons"></label><p>Jump to any topic, including app setup, model choices, dictation and Speak to Change.</p><button class="btn dark" type="button" data-action="guide">Open walkthrough ${icon('arrow')}</button></section>`;
}
function showGuide(step = 0) {
  const last = guideSteps.length - 1;
  guideStep = Math.max(0, Math.min(last, step));
  const s = guideSteps[guideStep];
  const opening = !modal.open || !modal.querySelector('#guide-topic');
  if (opening) {
    showModal(`<div class="tutorial">
      <div class="modal-head"><label class="eyebrow" for="guide-topic">Guide topic</label>
        <button class="modal-close" data-action="close" aria-label="Close walkthrough">×</button></div>
      <div class="field"><select id="guide-topic">${guideSteps.map((topic, i) =>
        `<option value="${i}">${esc(topic.tag)}</option>`).join('')}</select></div>
      <div class="guide-progress" aria-hidden="true">${guideSteps.map(() => '<span></span>').join('')}</div>
      <section aria-live="polite" aria-atomic="true">
        <h2></h2><p class="guide-body"></p>
        <div class="guide-takeaway">${icon('bolt', 18)}<span></span></div>
      </section>
      <div class="modal-actions">
        <button class="btn" type="button" id="guide-prev">Back</button>
        <span class="note"></span>
        <button class="btn dark" type="button" id="guide-next"></button>
      </div></div>`);
    modal.setAttribute('aria-label', 'L-Bridge guide');
    $('#guide-topic').onchange = (e) => showGuide(Number(e.target.value));
    $('#guide-prev').onclick = () => showGuide(guideStep - 1);
    $('#guide-next').onclick = () => guideStep === last ? modal.close() : showGuide(guideStep + 1);
  }
  const prev = $('#guide-prev'), next = $('#guide-next');
  const wasBack = document.activeElement === prev;
  $('#guide-topic').value = String(guideStep);
  modal.querySelectorAll('.guide-progress span').forEach((bar, i) =>
    bar.classList.toggle('done', i <= guideStep));
  modal.querySelector('h2').textContent = s.title;
  modal.querySelector('.guide-body').textContent = s.text;
  modal.querySelector('.guide-takeaway span').textContent = s.action;
  modal.querySelector('.modal-actions .note').textContent = `${guideStep + 1} / ${guideSteps.length}`;
  prev.disabled = guideStep === 0;
  next.innerHTML = guideStep === last ? 'Got it' : `Next ${icon('arrow')}`;
  if (opening) $('#guide-topic').focus();
  else if (wasBack && prev.disabled) next.focus();
}
document.addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.action === 'close' && helpReturn) {
    e.preventDefault();
    e.stopImmediatePropagation();
    restoreGoalForm();
    return;
  }
  if (b.dataset.action === 'guide') {
    e.preventDefault();
    showGuide();
  }
  if (b.dataset.help) {
    e.preventDefault();
    const t = helpTopics[b.dataset.help];
    if (!t) return;
    const draft = modal.open && modal.querySelector('#new-form');
    if (draft) helpReturn = Object.fromEntries(new FormData(draft));
    if (modal.open) modal.close();
    showModal(
      `<div class="modal-head"><div class="eyebrow">HELP</div><button class="modal-close" data-action="close" aria-label="Close help">×</button></div><h2>${esc(t.title)}</h2><p class="guide-body">${esc(t.text)}</p><div class="modal-actions"><button class="btn" data-action="guide">Full walkthrough</button><button class="btn dark" data-action="close">Got it</button></div>`,
    );
  }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'help-toggle') {
    helpEnabled = e.target.checked;
    localStorage.setItem('lbridge-help', helpEnabled ? 'on' : 'off');
    render(true);
    toast(
      helpEnabled ? 'Help icons shown' : 'Help icons hidden. The walkthrough is always in Settings.',
    );
  }
});

function restoreGoalForm() {
  const values = helpReturn;
  helpReturn = null;
  if (modal.open) modal.close();
  newGoal();
  for (const [key, value] of Object.entries(values || {})) {
    const input = modal.querySelector('[name="' + key + '"]');
    if (input) {
      if (input.type === 'checkbox') input.checked = true;
      else input.value = value;
    }
  }
  // Restoring values programmatically does not fire change events.
  const form = modal.querySelector('#new-form');
  form?.elements.role_mode?.onchange?.();
  workspaceUI.wireAccess(form);
}
document.addEventListener('DOMContentLoaded', () =>
  modal.addEventListener('cancel', (e) => {
    if (helpReturn) {
      e.preventDefault();
      restoreGoalForm();
    }
  }),
);
