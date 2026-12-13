// The player's account, public scores and share cards all use the game dialog.
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, m =>
    ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[m]);
  const fmt = n => Number(n || 0).toLocaleString('en-US');
  const nDays = n => fmt(n) + (n === 1 ? ' day' : ' days');
  const iconPaths = {
    player:'M16 8A4 4 0 1 1 8 8A4 4 0 1 1 16 8 M4 21V19C4 13 20 13 20 19V21',
    key:'M13 8.5A5.5 5.5 0 1 1 18.5 14H17L10 21H4V16L13 8.5ZM19 7.5H19.1',
    edit:'M4 16L16 4Q17 3 18 4L20 6Q21 7 20 8L8 20L3 21ZM14 6L18 10',
    exit:'M11 3H5Q3 3 3 5V19Q3 21 5 21H11M10 12H22L17 7M22 12L17 17',
    share:'M12 15V3M7 8L12 3L17 8M6 11H4V20H20V11H18',
    download:'M12 15V3M7 10L12 15L17 10M4 16V20H20V16',
    locked:'M5 11H19V21H5ZM8 11V7A4 4 0 0 1 16 7V11M12 15V17',
    back:'M21 12H4M11 5L4 12L11 19'
  };
  function icon(name, size = 16) {
    return '<svg class="icon" viewBox="0 0 24 24" width="'+size+'" height="'+size+'" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="'+iconPaths[name]+'"/></svg>';
  }

  // A small, symmetric pixel portrait. The stable seed is never saved in the SVG.
  function portrait(user) {
    let h = 569;
    for (const ch of String(user.id || user.name)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const color = ['#ff975c','#bba2ff','#7ec6ff','#58e6b5','#ff91b5','#ffc268'][h % 6];
    let pixels = '';
    for (let y=0; y<5; y++) for (let x=0; x<5; x++) {
      const p = Math.min(x,4-x);
      if ((h & 1 << (y*3+p)) || (y===2 && p===1)) pixels += 'M'+(x+1)+' '+(y+1)+'h1v1h-1Z';
    }
    return '<svg class="pc-avatar" aria-hidden="true" viewBox="0 0 7 7" fill="'+color+'"><path d="'+pixels+'"/></svg>';
  }

  let ui, active, resultLine;
  function init(hooks) {
    ui = hooks;
    $('account').onclick = () => profile();
    // Do not restore password fields or one-time codes from the back/forward cache.
    addEventListener('pagehide', () => {
      if (active?.root.querySelector('.pc-password-form, #pcCodes')) {
        active.root.closest('dialog')?.close();
        clearProfile(active);
      }
    });
    refresh();
  }
  function refresh() {
    if (!ui) return;
    const s = P99Sync.state();
    const account = $('account');
    const title = s.user ? s.user.name+' · Player profile' : 'Sign in or view guest profile';
    account.title = title;
    account.setAttribute('aria-label', title);
    account.setAttribute('aria-haspopup','dialog');
    account.dataset.session = s.user ? 'player' : 'guest';
    account.innerHTML = (s.user ? portrait(s.user) : icon('player'))+'<span>'+esc(s.user?.name || 'Sign in')+'</span>';
    if (active?.root.isConnected && !active.pending && (active.step==='main' || active.userId!==s.user?.id)) {
      paintProfile(active);
    }
    if (resultLine?.root.isConnected) resultLine.render(s);
  }

  function badge(a) {
    const tag = (a.id+' '+a.title).toLowerCase();
    if (/streak|daily/.test(tag)) return 'calendar';
    if (/tight|budget|save/.test(tag)) return 'wallet';
    if (/clear|mission|campaign|first/.test(tag)) return 'flag';
    if (/speed|fast|time/.test(tag)) return 'time';
    if (/perfect|fail|drop|clean/.test(tag)) return 'pulse';
    if (/all|final/.test(tag)) return 'trophy';
    return 'star';
  }
  function progress(stats) {
    const awards = stats.achievements || [];
    const missions = P99Levels.length;
    return `<div class="pc-stats">
      <div>Cleared<b>${fmt(stats.cleared)}<small> / ${missions}</small></b></div>
      <div>Daily streak<b>${nDays(stats.streak)}</b></div>
      <div>Campaign pts<b>${fmt(stats.total)}</b></div>
    </div>
    <div class="pc-progress" aria-hidden="true">${P99Levels.map((_,i)=>'<b class="'+(i<stats.cleared?'lit':'')+'"></b>').join('')}</div>
    <div class="pc-achievements">
      <div class="line"><h2>Achievements <small>${awards.filter(a=>a.unlocked).length} / ${awards.length}</small></h2>
        <span>Best streak · ${nDays(stats.bestStreak)}</span>
      </div>
      <ul>${awards.map(a=>`<li class="${a.unlocked?'earned':''}">
        <span class="pc-medal">${a.unlocked?ico(badge(a),19):icon('locked',15)}</span>
        <div><b>${esc(a.title)}</b><p>${esc(a.description)}</p></div>
        ${a.unlocked?'<span class="success" aria-label="Unlocked">'+ico('check')+'</span>':'<span aria-label="Locked"></span>'}
      </li>`).join('')}</ul>
    </div>`;
  }
  function syncTitle(s) {
    if (!s.online) return 'Offline';
    if (s.busy) return 'Syncing…';
    if (s.error) return 'Sync paused';
    return 'Synced';
  }
  function authControls(s) {
    const providers = (s.providers || []).filter(p=>p==='google' || p==='github');
    const passkey = globalThis.isSecureContext && globalThis.PublicKeyCredential &&
      navigator.credentials?.get && navigator.credentials?.create;
    return `<div class="pc-auth">
      <p>Sign in to sync your progress. Your nickname and best scores will appear on the public leaderboard. Guest scores stay separate until you import them.</p>
      ${s.passwords ? `<div class="pc-options pc-ways">
        <button class="primary" data-action="passwordLogin">${icon('locked')}Sign in with password</button>
        <button class="secondary" data-action="passwordRegister">Create account</button>
      </div>` : ''}
      ${passkey ? `<div class="pc-options ${s.passwords?'pc-ways pc-other':''}">
        <button class="${s.passwords?'secondary':'primary'}" data-action="login">${icon('key')}Sign in with passkey</button>
        <button class="secondary" data-action="register">Create passkey</button>
      </div>` : '<p class="pc-small">Passkeys require HTTPS and a browser with passkey support.</p>'}
      ${providers.length ? '<div class="pc-options pc-oauth">'+providers.map(p=>'<button class="secondary" data-action="'+p+'">Continue with '+(p==='google'?'Google':'GitHub')+'</button>').join('')+'</div>' : ''}
      ${s.passwords ? '<button class="pc-text-action" data-action="recover">Use a recovery code</button>' : ''}
    </div>`;
  }
  const passwordSteps = {
    passwordLogin: {method:'login', title:'Sign in with password', button:'Sign in',
      intro:'Use your private username to sign in. Your nickname is for the public leaderboard.'},
    passwordRegister: {method:'register', title:'Create account', button:'Create account',
      intro:'Your username stays private. P99 gives you a separate public nickname for your scores. If you already use a passkey, sign in first to add a password to that profile.'},
    recover: {method:'recover', title:'Reset password', button:'Reset and sign in',
      intro:'Enter a saved recovery code and choose a new password. This replaces all your previous codes.'},
    addPassword: {method:'add', title:'Add a password', button:'Verify passkey and save',
      intro:'Keep your passkey and add another way to sign in. Your device will ask you to verify your passkey.'},
    changePassword: {method:'change', title:'Change password', button:'Change password',
      intro:'This signs you out on other devices and replaces all your previous recovery codes.'},
    newCode: {method:'rotate', title:'Replace recovery codes', button:'Replace codes',
      intro:'Confirm your password to get five new recovery codes. Your old codes will stop working immediately.'}
  };
  function passwordSettings(user) {
    if (!user.login) return user.provider==='passkey' ? `<div class="pc-credentials">
      <button class="secondary" data-action="addPassword">${icon('locked')}Add a password</button>
    </div>` : '';
    return `<div class="pc-credentials">
      <div>Private username <strong class="pc-login-name">${esc(user.login)}</strong></div>
      <div class="pc-options">
        <button class="secondary" data-action="changePassword">Change password</button>
        <button class="secondary" data-action="newCode">Replace recovery codes</button>
      </div>
    </div>`;
  }
  function passwordForm(step,user) {
    const {method,title,button,intro}=passwordSteps[step];
    const signingIn=method==='login', changing=method==='change' || method==='rotate';
    const create=method==='register' || method==='add';
    const password=(id,name,label,autocomplete,help=false)=>`<label for="${id}">${label}</label>
      <input id="${id}" type="password" name="${name}" data-private required autocomplete="${autocomplete}"
        ${help?'aria-describedby="pcPasswordHelp"':''} spellcheck="false" autocapitalize="off" autocorrect="off">
      ${help?'<small id="pcPasswordHelp">Use 15–128 characters. A phrase of several words works well.</small>':''}`;
    return `<form class="pc-password-form" method="post" aria-label="${title}">
      <button class="pc-back" type="button" data-action="main">${icon('back',14)}Player profile</button>
      <p>${intro}</p>
      ${changing ? `<input type="text" name="username" autocomplete="username" value="${esc(user.login)}" readonly hidden>` :
        `<label for="pcUsername">Private username</label>
        <input id="pcUsername" name="username" type="text" autocomplete="username" required
          ${create?'aria-describedby="pcUserHelp"':''} autocapitalize="off" spellcheck="false" autocorrect="off">
        ${create?'<small id="pcUserHelp">Use 3–24 letters, numbers, underscores or hyphens. You can’t change this later.</small>':''}`}
      ${method==='recover' ? `<label for="pcCode">Recovery code</label>
        <input id="pcCode" name="code" type="password" data-private required autocomplete="one-time-code"
          spellcheck="false" autocapitalize="off" autocorrect="off">` : ''}
      ${changing ? password('pcCurrent','current','Current password','current-password') : ''}
      ${method==='rotate' ? '' : signingIn ? password('pcPassword','password','Password','current-password') :
        password('pcPassword','password','New password','new-password',true)+password('pcConfirm','confirm','Confirm new password','new-password')}
      <div class="pc-reveal">
        <button type="button" aria-pressed="false" data-action="showPassword"><span>${ico('check',13)}</span>${method==='recover'?'Show code and passwords':signingIn || method==='rotate'?'Show password':'Show passwords'}</button>
        ${signingIn?'<button type="button" class="pc-text-action" data-action="recover">Use a recovery code</button>':''}
      </div>
      <p class="pc-message" role="status" aria-live="polite"></p>
      <button class="primary" id="pcSubmit" type="submit">${button} ${ico('arrow',16)}</button>
      ${signingIn?'<button type="button" class="pc-text-action" data-action="passwordRegister">Create an account</button>':''}
      ${step==='passwordRegister' || step==='recover'?'<button type="button" class="pc-text-action" data-action="passwordLogin">Sign in with password</button>':''}
    </form>`;
  }
  function submitPassword(view,form) {
    const method=passwordSteps[view.step].method;
    const fields={};
    const invalid=(input,text)=>{
      input.setAttribute('aria-invalid','true');
      input.focus();
      message(view,text,true);
    };
    const find=id=>form.querySelector('#'+id);
    const username=find('pcUsername'), current=find('pcCurrent'), code=find('pcCode');
    const password=find('pcPassword'), confirm=find('pcConfirm');
    if (username) {
      fields.login=username.value.trim();
      if (!/^[a-zA-Z0-9_-]{3,24}$/.test(fields.login)) return invalid(username,'Use 3–24 letters, numbers, underscores or hyphens.');
    }
    if (code) {
      fields.code=code.value.trim();
      if (!fields.code) return invalid(code,'Enter one of your saved recovery codes.');
    }
    if (current) fields.current=current.value;
    if (password) {
      fields.password=password.value;
      const length=Array.from(fields.password.normalize('NFC')).length;
      if (method!=='login' && (length<15 || length>128 || !fields.password.trim())) return invalid(password,'Use 15–128 characters for your new password.');
      if (confirm && confirm.value!==fields.password) return invalid(confirm,'The passwords don’t match. Check both entries.');
    }
    perform(view,view.step,fields);
  }
  function clearProfile(view) {
    if (!view) return;
    view.root.replaceChildren();
    view.root.onclick=view.root.onsubmit=view.root.oninput=null;
    view.html='';
    if (view===active) active=null;
  }
  function recoveryPanel(login) {
    return `<div class="pc-issued">
      <p>Save these codes in a password manager for <strong>${esc(login)}</strong>. Each code works once, and using one replaces the whole set.</p>
      <p class="pc-once">You’ll only see these codes here. Keep them private.</p>
      <div id="pcCodes" role="group" aria-label="New recovery codes"></div>
      <div class="pc-options">
        <button class="secondary" data-action="copyCodes">${ico('copy',16)}Copy codes</button>
        <button class="primary" data-action="doneCodes">Done ${ico('check',16)}</button>
      </div>
    </div>`;
  }
  async function copyCodes(view) {
    const group=view.root.querySelector('#pcCodes');
    try {
      await navigator.clipboard.writeText([...group.children].map(el=>el.textContent).join('\n'));
      if (group.isConnected) message(view,'Codes copied. Save them somewhere private.');
    } catch {
      if (!group.isConnected) return;
      const range=document.createRange();
      range.selectNodeContents(group);
      const selection=getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
      message(view,'Use your device’s Copy command to copy the selected codes.');
    }
  }
  function profile(back) {
    ui.openDialog('Player profile','<section id="cloudProfile"></section>');
    const view = active = {root:$('cloudProfile'),back,step:'main',pending:false};
    const dialog=view.root.closest('dialog');
    dialog.addEventListener('close',()=>clearProfile(view),{once:true});
    view.root.oninput=e=>{
      e.target.removeAttribute('aria-invalid');
      if (!view.pending) message(view,'');
    };
    view.root.onclick = e => {
      const button=e.target.closest('[data-action]');
      const action=button?.dataset.action;
      if (!action || view.pending) return;
      const s = P99Sync.state();
      if (action==='showPassword') {
        const visible=button.getAttribute('aria-pressed')!=='true';
        button.setAttribute('aria-pressed',String(visible));
        view.root.querySelectorAll('[data-private]').forEach(el=>el.type=visible?'text':'password');
        return;
      }
      if (action==='copyCodes') return copyCodes(view);
      if (s.passwords && Object.hasOwn(passwordSteps,action)) {
        const username=view.root.querySelector('#pcUsername')?.value;
        view.step=action;
        paintProfile(view);
        dialog.scrollTop=0;
        const login=view.root.querySelector('#pcUsername');
        if (login && username) login.value=username;
        (login || view.root.querySelector('#pcCurrent'))?.focus({preventScroll:true});
        return;
      }
      if (action==='back') return back();
      if (action==='google' || action==='github') {
        if (s.providers?.includes(action)) ui.guard(()=>location.assign('/api/auth/'+action));
        return;
      }
      if (action==='edit' || action==='delete' || action==='main' || action==='doneCodes') {
        view.step=action==='doneCodes'?'main':action;
        paintProfile(view);
        dialog.scrollTop=0;
        if (action==='edit') { $('pcNickname').focus(); $('pcNickname').select(); }
        else if (action==='delete') view.root.querySelector('[data-action="main"]').focus();
        else view.root.querySelector('button')?.focus({preventScroll:true});
        return;
      }
      perform(view,action);
    };
    view.root.onsubmit = e => {
      e.preventDefault();
      if (view.pending) return;
      if (Object.hasOwn(passwordSteps,view.step)) return submitPassword(view,e.target);
      if (view.step!=='edit') return;
      const name = $('pcNickname').value.trim();
      if (!/^[a-zA-Z0-9_-]{3,18}$/.test(name)) {
        message(view,'Use 3–18 letters, numbers, underscores or hyphens.',true);
        $('pcNickname').focus();
        return;
      }
      perform(view,'rename',name);
    };
    paintProfile(view);
  }
  function message(view,text,bad=false) {
    const status = view.root.querySelector('.pc-message');
    status.textContent = text;
    status.classList.toggle('red',bad);
    if (bad) status.scrollIntoView({block:'nearest'});
  }
  async function perform(view,action,payload) {
    if (view.pending) return;
    const actions = {
      register:[()=>P99Sync.passkey('register'),'Follow your device’s prompt to create a passkey.','Account created.'],
      login:[()=>P99Sync.passkey('login'),'Choose a saved passkey on your device.','Signed in.'],
      rename:[()=>P99Sync.rename(payload),'Saving nickname…','Nickname updated.'],
      logout:[()=>P99Sync.logout(),'Signing out…','Signed out.'],
      import:[()=>P99Sync.importGuest(),'Checking guest replays…','Guest scores imported.'],
      retry:[()=>P99Sync.retry(),'Connecting…',''],
      remove:[()=>P99Sync.removeAccount(),'Deleting account…','Account deleted.']
    };
    if (Object.hasOwn(passwordSteps,action)) {
      const method=passwordSteps[action].method;
      const status=method==='login' ? 'Signing in…' : method==='add' ? 'Verify your passkey on this device.' : 'Saving…';
      actions[action]=[()=>P99Sync.password(method,payload),status,method==='login'?'Signed in.':''];
    }
    if (!Object.hasOwn(actions,action)) return;
    const [run,pending,done] = actions[action];
    view.pending = true;
    const buttons = view.root.querySelectorAll('button:not(:disabled),input:not(:disabled)');
    buttons.forEach(b=>b.disabled=true);
    message(view,pending);
    try {
      const reply=await run();
      if (active!==view || !view.root.isConnected || !view.root.closest('dialog')?.open) {
        if (reply?.codes) ui.tell('Replace recovery codes in your profile to save a new set.',5000);
        return;
      }
      const user=P99Sync.state().user;
      if (reply?.codes?.length) {
        view.userId=user?.id;
        view.codeLogin=reply.login || user?.login || payload?.login || 'your account';
        view.step='codes';
        paintProfile(view);
        // No code values in the render cache, analytics, URL or browser storage.
        const group=view.root.querySelector('#pcCodes');
        for (const value of reply.codes) {
          const line=document.createElement('code');
          line.textContent=value;
          group.append(line);
        }
        view.root.querySelector('[data-action="copyCodes"]').focus({preventScroll:true});
      } else {
        view.step='main';
        paintProfile(view);
        message(view,done);
      }
      view.root.closest('dialog').scrollTop=0;
    } catch (error) {
      if (view===active && view.root.isConnected) message(view,error?.message || 'Please try again.',true);
    } finally {
      buttons.forEach(b=>b.disabled=false);
      view.pending = false;
      refresh();
    }
  }

  function paintProfile(view) {
    const s=P99Sync.state(), user=s.user;
    if (view.step==='codes' && user?.login===view.codeLogin && view.root.querySelector('#pcCodes')) {
      view.userId=user.id;
      return;
    }
    if (view.userId!==user?.id) view.step='main';
    view.userId=user?.id;
    const root=view.root;
    const focused=root.contains(document.activeElement) ? document.activeElement.dataset.action : null;
    const back=view.back ? '<button data-action="back" class="pc-back">'+icon('back',14)+'Back</button>' : '';
    const step=passwordSteps[view.step];
    $('dialogTitle').textContent=step?.title || (view.step==='codes'?'Save your recovery codes':'Player profile');
    let html;
    if (step) {
      html=passwordForm(view.step,user);
    } else if (view.step==='codes') {
      html=recoveryPanel(view.codeLogin);
    } else if (view.step==='edit') {
      html=`<form class="pc-edit">
        <label for="pcNickname">Public nickname</label>
        <input id="pcNickname" autocomplete="nickname" required maxlength="18" value="${esc(user.name)}" autocapitalize="off" spellcheck="false" aria-describedby="pcNameHelp">
        <p id="pcNameHelp">Use 3–18 letters, numbers, underscores or hyphens. This name appears next to your scores.</p>
        <div class="actions"><button type="button" class="secondary" data-action="main">Cancel</button><button class="primary">Save nickname</button></div>
      </form>`;
    } else if (view.step==='delete') {
      html=`<div class="pc-delete">
        <h2>Delete ${esc(user.name)}?</h2>
        <p>This permanently deletes your account, progress and public scores. You can’t undo this.</p>
        <div class="actions"><button class="secondary" data-action="main">Cancel</button><button class="secondary pc-danger" data-action="remove">Delete permanently</button></div>
      </div>`;
    } else {
      const provider=({github:'GitHub',google:'Google',passkey:'Passkey',password:'Password'})[user?.provider] || 'Account';
      const identity=user ? `
        ${portrait(user)}
        <div><div class="pc-name"><strong>${esc(user.name)}</strong><button class="icon-btn" data-action="edit" title="Edit nickname" aria-label="Edit nickname">${icon('edit',15)}</button></div>
          <small>${esc(provider)} · ${syncTitle(s)}</small></div>
        <button data-action="logout" class="pc-logout">${icon('exit',15)}Sign out</button>` :
        '<span class="pc-avatar">'+icon('player',24)+'</span><div><strong>Guest player</strong><small>Saved on this device</small></div>';
      html=`${back}<div class="pc-identity">${identity}</div>
        ${s.error || !s.online ? `<div class="pc-warning"><span>${esc(s.error || 'Offline. Connect to sync your scores.')}</span><button data-action="retry">Retry</button></div>` : ''}
        ${user && s.passwords ? passwordSettings(user) : ''}
        ${user ? (s.guestCount>0 ? `<div class="pc-import">
          <p>${fmt(s.guestCount)} guest ${s.guestCount===1?'score is':'scores are'} available on this device. Import to publish your best scores under <b>${esc(user.name)}</b>.</p>
          <button data-action="import" class="secondary">${icon('download')}Import guest scores</button>
        </div>` : '') : authControls(s)}
        <p class="pc-message" role="status" aria-live="polite"></p>
        ${progress(s.stats)}
        ${user ? '<button class="pc-remove" data-action="delete">'+ico('trash',14)+'Delete account</button>' : ''}`;
    }
    if (view.step!=='main' && !step) html+='<p class="pc-message" role="status" aria-live="polite"></p>';
    if (view.html===html) return;
    view.html=html;
    root.innerHTML=html;
    if (focused) root.querySelector('[data-action="'+focused+'"]')?.focus({preventScroll:true});
  }

  // A response can arrive after the player has switched tabs, reloaded the
  // table or opened another dialog. Only its originating view may paint it.
  function global(pane,key) {
    const node = document.createElement('section');
    node.className='pc-board';
    pane.replaceChildren(node);
    const daily=key.startsWith('daily-');
    node.innerHTML=`<div class="pc-board-tools">
      <button data-scope="here">${daily?'This challenge':'This mission'}</button>
      <button data-scope="all">Campaign totals</button>
      <button class="icon-btn" data-scope="refresh" title="Refresh scores" aria-label="Refresh scores">${ico('reset',16)}</button>
    </div>
    <div class="pc-board-results" aria-live="polite"></div>
    <div class="pc-board-note"></div>`;
    const results=node.querySelector('.pc-board-results');
    const note=node.querySelector('.pc-board-note');
    let current=key, version=0;
    function tab(scope) {
      if (scope==='all') current='overall';
      if (scope==='here') current=key;
      return load();
    }
    node.querySelectorAll('[data-scope]').forEach(b=>b.onclick=()=>tab(b.dataset.scope));
    function show(rows,limit,all) {
      const visible=rows.slice(0,limit);
      const me=rows.find(row=>row.mine);
      if (me && !visible.includes(me)) visible.push(me);
      results.innerHTML = rows.length ? `<table>
        <thead><tr><th scope="col">Rank</th><th scope="col">Player</th><th scope="col">${all?'Cleared':'Healthy'}</th><th scope="col">Score</th></tr></thead>
        <tbody>${visible.map(r=>`<tr class="${r.mine?'pc-me':''}">
          <td>${fmt(r.rank)}</td>
          <th scope="row"><span title="${esc(r.name)}">${esc(r.name)}</span>${r.mine?'<small>You</small>':''}</th>
          <td>${fmt(r.good)}/${fmt(r.duration)}${all?'':' s'}</td>
          <td>${fmt(r.score)}</td></tr>`).join('')}</tbody></table>
          ${rows.length>visible.length?'<button class="pc-more">Show more '+ico('down',15)+'</button>':''}` :
        '<div class="pc-empty">'+ico('trophy',28)+'<b>No scores yet</b><p>Finish a run while signed in to set the first score.</p></div>';
      const more=results.querySelector('.pc-more');
      if (more) more.onclick=()=>show(rows,limit+10,all);
    }
    async function load() {
      const request=++version, all=current==='overall';
      node.querySelector('[data-scope="here"]').setAttribute('aria-pressed',String(!all));
      node.querySelector('[data-scope="all"]').setAttribute('aria-pressed',String(all));
      results.innerHTML='<div class="pc-empty">Loading scores…</div>';
      note.innerHTML='';
      try {
        const rows=await P99Sync.ranks(current);
        if (request!==version || !node.isConnected) return;
        show(rows,10,all);
        note.innerHTML='<p>'+(all?'Total of each player’s best score on every campaign mission.':'Best score per player. The server checks every replay.')+'</p>';
        if (!P99Sync.state().user) {
          const sign=document.createElement('button');
          sign.textContent='Sign in';
          sign.onclick=()=>profile(()=>{
            ui.leaderboard();
            $('shared')?.click();
            if (all) $('ranking')?.querySelector('[data-scope="all"]')?.click();
          });
          note.append(sign);
        }
      } catch (error) {
        if (request!==version || !node.isConnected) return;
        results.innerHTML='<div class="pc-empty"><b>Scores unavailable</b><p>'+esc(error?.message || 'Check your connection and try again.')+'</p><button class="secondary">Retry</button></div>';
        results.querySelector('button').onclick=load;
      }
    }
    return load();
  }

  function result(key,r) {
    const report=$('report');
    if (!report || key==='sandbox') return;
    report.innerHTML=icon('share')+'Share result';
    report.onclick=()=>share(key,r);
    if ($('myScores')) $('myScores').onclick=ui.leaderboard;
    const root=$('pcResultSync') || document.createElement('div');
    root.id='pcResultSync';
    root.setAttribute('role','status');
    report.parentElement.after(root);
    resultLine={root, render(s) {
      const text=s.user ? (s.busy?'Syncing scores…':!s.online?'Offline · sync pending':s.error?'Score sync paused':'Best scores synced') : 'Guest score · saved on this device';
      root.innerHTML=(s.user && !s.busy && s.online && !s.error ? ico('check',14):'')+text;
      if (!s.user || s.error || !s.online) {
        const button=document.createElement('button');
        button.textContent=s.user?'Profile':'Sign in';
        button.onclick=()=>profile(ui.resultDialog);
        root.append(button);
      }
    }};
    resultLine.render(P99Sync.state());
  }
  function scorecard(canvas,level,label,r) {
    const ctx=canvas.getContext('2d');
    const scene=document.createElement('canvas');
    scene.width=212;
    scene.height=92;
    paintSky(scene,Math.max(0,level.id-1));
    ctx.imageSmoothingEnabled=false;
    ctx.drawImage(scene,0,0,1200,520);
    const left=ctx.createLinearGradient(0,0,1100,0);
    left.addColorStop(0,'#0e1425f7');
    left.addColorStop(.42,'#101527c9');
    left.addColorStop(.85,'#18162a11');
    ctx.fillStyle=left;
    ctx.fillRect(0,0,1200,520);
    const bottom=ctx.createLinearGradient(0,280,0,512);
    bottom.addColorStop(0,'#0c132000');
    bottom.addColorStop(1,'#0c1320');
    ctx.fillStyle=bottom;
    ctx.fillRect(0,280,1200,240);
    ctx.fillStyle='#0c1320';
    ctx.fillRect(0,518,1200,112);
    function text(value,x,y,size,color,mono=false,max=1090) {
      ctx.fillStyle=color;
      ctx.font='700 '+size+'px '+(mono?'Jet, monospace':'Inter, sans-serif');
      ctx.fillText(value,x,y,max);
    }
    ctx.save();
    ctx.translate(56,36);
    ctx.scale(1.6,1.6);
    const logo=document.querySelectorAll('.brand svg path');
    if (typeof Path2D==='function' && logo.length===3) {
      ctx.strokeStyle='#ff8757';
      ctx.lineWidth=4.8;
      ctx.stroke(new Path2D(logo[0].getAttribute('d')));
      ctx.fillStyle='#fff';
      for (const p of [logo[1],logo[2]]) ctx.fill(new Path2D(p.getAttribute('d')),'evenodd');
      ctx.translate(26,0);
      ctx.fill(new Path2D(logo[2].getAttribute('d')),'evenodd');
    } else text('P99',0,30,40,'#fff',true);
    ctx.restore();
    text(label.toUpperCase(),56,164,28,'#d4dbfa',true);
    text(level.title,52,244,70,'#ffffff',false,835);
    text(fmt(r.score),48,379,125,r.win?'#61e5b7':'#ffae7f',true);
    text(r.win?'POINTS  /  CLEARED':'POINTS  /  ATTEMPT',56,428,27,'#f1f5ff',true);
    ctx.fillStyle='#394255';
    ctx.fillRect(56,466,1088,2);
    [[r.good+' / '+r.duration+' s','Healthy time'],[fmt(r.worst)+' ms','Worst P99'],['$'+fmt(r.peakCost),'Peak cost']].forEach(([v,title],i)=>{
      text(title,56+i*380,524,28,'#afbad1');
      text(v,56+i*380,584,43,'#ffffff',true,350);
    });
  }
  function share(key,r) {
    const daily=key.startsWith('daily-');
    const level=daily ? P99Rules.daily(P99Levels,key.slice(6)) : P99Levels[Number(key.slice(9))-1];
    const label=daily ? 'Daily · '+key.slice(6) : 'Mission '+String(level.id).padStart(2,'0');
    const title='P99 · '+label+' · '+level.title;
    const url=new URL(location.pathname,location.origin);
    url.searchParams.set(daily?'daily':'mission',daily?'1':String(level.id));
    const text=title+'\n'+(r.win?'Cleared':'Attempt')+' · '+fmt(r.score)+' points\n'+r.good+'/'+r.duration+' healthy seconds · $'+fmt(r.peakCost)+' peak cost · '+fmt(r.failed)+' failed requests.\nCan you beat my score?';
    const message=text+'\n'+url.href;
    ui.openDialog('Share result',`<div class="pc-share">
      <canvas id="pcCard" width="1200" height="630" role="img" aria-label="${esc(text)}"></canvas>
      <p>${daily?'This link opens the daily challenge, which changes at midnight UTC.':'The link opens '+esc(level.title)+' so friends can try the same mission.'}</p>
      <div class="pc-options">
        <button id="pcCopy" class="secondary">${ico('copy',15)}Copy result</button>
        <button id="pcSave" class="secondary">${icon('download')}Save PNG</button>
        ${navigator.share?'<button id="pcNative" class="primary">'+icon('share')+'Share</button>':''}
      </div>
      <p class="pc-message" role="status"></p>
      <button id="pcReturn" class="pc-back">${icon('back',14)}Back to results</button>
    </div>`);
    const canvas=$('pcCard'), root=canvas.parentElement;
    const note=root.querySelector('.pc-message');
    const draw=()=>scorecard(canvas,level,label,r);
    draw();
    document.fonts?.ready.then(()=>{ if (canvas.isConnected) draw(); });
    $('pcReturn').onclick=ui.resultDialog;
    function manual() {
      note.textContent='Select and copy your result below.';
      const field=root.querySelector('textarea') || document.createElement('textarea');
      field.readOnly=true;
      field.value=message;
      field.setAttribute('aria-label','Score and challenge link');
      note.after(field);
      field.focus();
      field.select();
    }
    $('pcCopy').onclick=async()=>{
      try {
        await navigator.clipboard.writeText(message);
        note.textContent='Result and challenge link copied.';
      } catch { if (root.isConnected) manual(); }
    };
    $('pcSave').onclick=()=>{
      const link=document.createElement('a');
      link.download='p99-'+key+'.png';
      link.href=canvas.toDataURL('image/png');
      link.click();
    };
    if ($('pcNative')) $('pcNative').onclick=async()=>{
      try { await navigator.share({title,text,url:url.href}); }
      catch (e) { if (e?.name!=='AbortError' && root.isConnected) manual(); }
    };
  }
  globalThis.P99Cloud=Object.freeze({init,refresh,global,result});
})();
