// The friends screens: the always-visible Friends button, the Friends dialog (chat, friends,
// requests, add), player profiles, the "invite friends" dialog and invitation pop-ups.
// Everything here is DOM; the data and the network are in social.js.

import { statusLine, winRate, dateOf } from './social-format.js';
import { itemName } from './arena/items.js';

const $ = (sel) => document.querySelector(sel);
const el = (tag, props = {}, ...kids) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids.filter((k) => k !== null && k !== undefined));
  return e;
};
const dot = (presence) => el('i', { className: `pdot ${presence}`, title: presence });
const badge = (n) => (n > 0 ? el('b', { className: 'fbadge', textContent: n > 9 ? '9+' : String(n) }) : null);

/**
 * @param {object} o
 * @param {object} o.social          createSocial(...)
 * @param {() => object|null} o.user   the signed-in account (null for guests)
 * @param {() => string|null} o.roomCode   code of the room you are in (null outside rooms)
 * @param {(code:string) => void} o.joinRoom   leave what you are doing and join that room
 * @param {() => string} o.inviteLink   link to the current room (for "copy link")
 * @param {(msg:string) => void} o.toast
 * @param {() => void} o.ping            sound for a new message / invitation
 */
export function createSocialUi({ social, user, roomCode, joinRoom, inviteLink, toast, ping }) {
  const dock = $('#friends-btn');
  const dlg = $('#friends-dialog');
  const body = $('#friends-body');
  const tabs = $('#friends-tabs');
  const logEl = $('#friends-log');
  const input = $('#friends-input');
  const peek = $('#friends-peek');
  const popups = $('#invite-popups');
  const profileDlg = $('#profile-dialog');
  const inviteDlg = $('#invite-dialog');
  let tab = 'chat';
  let thread = null; // friend id whose conversation is shown in the chat tab; null = everything this session
  let history = []; // that conversation, loaded from the server
  let peekTimer;
  const baseTitle = document.title;
  const NOTIFY_KEY = 'bd-notify';
  const stored = (v) => { try { return v === undefined ? localStorage.getItem(NOTIFY_KEY) : localStorage.setItem(NOTIFY_KEY, v); } catch { return null; } };
  const desktopOn = () => stored() === '1' && globalThis.Notification?.permission === 'granted';
  /** A system notification, only while this tab is in the background (otherwise the sound and the pop-ups are enough). */
  function desktop(title, text, onclick) {
    if (!document.hidden || !desktopOn()) return;
    try {
      const n = new Notification(title, { body: text, tag: `bd-${title}`, icon: './assets/icon.png' });
      n.onclick = () => { window.focus(); n.close(); onclick?.(); };
    } catch { /* not allowed here */ }
  }
  const notifyBox = $('#friends-notify');
  notifyBox.checked = desktopOn();
  notifyBox.hidden = !globalThis.Notification;
  notifyBox.parentElement.hidden = !globalThis.Notification;
  notifyBox.addEventListener('change', async () => {
    if (!notifyBox.checked) return stored('0');
    const r = globalThis.Notification?.permission === 'granted' ? 'granted' : await Notification.requestPermission().catch(() => 'denied');
    stored(r === 'granted' ? '1' : '0');
    notifyBox.checked = r === 'granted';
    if (r !== 'granted') toast('Your browser blocked notifications for this site');
  });

  const nameOf = (id) => social.friend(id)?.name ?? '?';

  // ------------------------------------------------------------- button ---
  function drawButton() {
    const signed = Boolean(user());
    const n = signed ? social.attention() : 0;
    dock.classList.toggle('attention', n > 0);
    dock.querySelector('.fcount').replaceChildren(...(badge(n) ? [badge(n)] : []));
    dock.title = signed ? 'Friends' : 'Friends (sign in to use)';
    document.title = n > 0 ? `(${n}) ${baseTitle}` : baseTitle; // the tab shows that something waits for you
  }

  // ----------------------------------------------------------- the dialog ---
  function open(which) {
    if (which) tab = which;
    if (!user()) return toast('Sign in to add friends and send messages');
    if (!dlg.open) dlg.showModal();
    draw();
  }

  function draw() {
    if (!dlg.open) return;
    for (const b of tabs.querySelectorAll('button')) {
      b.classList.toggle('on', b.dataset.tab === tab);
      const n = { chat: social.unread(), friends: 0, requests: social.incoming.length, add: 0 }[b.dataset.tab];
      b.querySelector('.tb').replaceChildren(...(badge(n) ? [badge(n)] : []));
    }
    $('#friends-compose').hidden = tab !== 'chat';
    if (tab === 'chat') drawChat();
    else if (tab === 'friends') drawFriends();
    else if (tab === 'requests') drawRequests();
    else drawAdd();
  }

  tabs.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (b) { tab = b.dataset.tab; draw(); }
  });
  dock.addEventListener('click', () => open(social.unread() ? 'chat' : social.incoming.length ? 'requests' : null)); // go where something is waiting
  $('#friends-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });

  // chat: everything you sent or got on this page, or one conversation
  const stamp = (t) => { const d = new Date(t); const hm = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); return d.toDateString() === new Date().toDateString() ? hm : `${d.toLocaleDateString([], { day: '2-digit', month: 'short' })} ${hm}`; };
  function msgLine(m) {
    const mine = m.from === social.me;
    const who = mine ? `You → ${nameOf(m.to)}` : `${nameOf(m.from)}`;
    return el('li', { className: `dm ${mine ? 'mine' : ''}` }, el('b', { textContent: thread ? (mine ? 'You' : nameOf(m.from)) : who }), ' ', el('span', { textContent: m.body }), el('time', { textContent: stamp(m.at) }));
  }
  function drawChat() {
    const sel = $('#friends-thread');
    const keep = sel.value;
    sel.replaceChildren(el('option', { value: '', textContent: 'All messages' }), ...social.friends.map((f) => el('option', { value: String(f.id), textContent: `${f.name}${f.unread ? ` (${f.unread})` : ''}` })));
    sel.value = thread ? String(thread) : keep && social.friend(Number(keep)) ? keep : '';
    const rows = thread ? history : social.feed;
    const near = logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 40;
    logEl.replaceChildren(...(rows.length ? rows.map(msgLine) : [el('li', { className: 'empty', textContent: thread ? 'No messages yet. Say hi!' : 'Messages you send and get appear here, on every screen. Type /FriendName message to write to someone, or pick a friend above.' })]));
    if (near || !logEl.dataset.init) logEl.scrollTop = logEl.scrollHeight;
    logEl.dataset.init = '1';
    body.hidden = true;
    logEl.hidden = false;
    $('#friends-thread').hidden = false;
    input.placeholder = thread ? `Message ${nameOf(thread)}…` : '/FriendName message';
  }

  async function openThread(id) {
    thread = id;
    history = [];
    if (id) {
      try { history = await social.history(id); } catch (e) { toast(e.message); }
      social.read(id).catch(() => {});
      history = history.concat(social.feed.filter((m) => (m.from === id || m.to === id) && !history.some((h) => h.id === m.id)));
    }
    tab = 'chat';
    draw();
    input.focus();
  }
  $('#friends-thread').addEventListener('change', (e) => openThread(Number(e.target.value) || null));

  function showList() {
    logEl.hidden = true;
    $('#friends-thread').hidden = true;
    body.hidden = false;
  }

  function friendRow(f) {
    return el('li', { className: 'frow' },
      dot(f.presence),
      el('button', { className: 'fname linklike', title: 'Profile', onclick: () => showProfile(f.id) }, f.name, badge(f.unread)),
      el('span', { className: 'fstatus', textContent: statusLine(f.presence, f.lastSeen) }),
      f.room && f.room !== roomCode() ? el('button', { className: 'small', textContent: 'Join', title: `Join ${f.name}'s room`, onclick: () => joinFriend(f) }) : null,
      el('button', { className: 'ghost small', textContent: '💬', title: `Message ${f.name}`, onclick: () => openThread(f.id) }));
  }
  function joinFriend(f) {
    dlg.close();
    profileDlg.close();
    inviteDlg.close();
    joinRoom(f.room);
  }
  function drawFriends() {
    showList();
    const f = [...social.friends].sort((a, b) => (a.presence === 'offline') - (b.presence === 'offline') || a.name.localeCompare(b.name));
    body.replaceChildren(el('ul', { className: 'flist' }, ...(f.length ? f.map(friendRow) : [el('li', { className: 'empty', textContent: 'No friends yet. Use “Add” to find players by name, or open someone’s profile.' })])));
  }
  function drawRequests() {
    showList();
    const rows = social.incoming.map((r) => el('li', { className: 'frow' },
      el('button', { className: 'fname linklike', onclick: () => showProfile(r.id) }, r.name),
      el('span', { className: 'fstatus', textContent: 'wants to be your friend' }),
      el('button', { className: 'small', textContent: 'Accept', onclick: () => run(() => social.accept(r.id)) }),
      el('button', { className: 'ghost small', textContent: 'Decline', onclick: () => run(() => social.decline(r.id)) })));
    const sent = social.outgoing.map((r) => el('li', { className: 'frow' },
      el('button', { className: 'fname linklike', onclick: () => showProfile(r.id) }, r.name),
      el('span', { className: 'fstatus', textContent: 'request sent' }),
      el('button', { className: 'ghost small', textContent: 'Cancel', onclick: () => run(() => social.decline(r.id)) })));
    const blocked = social.blocked.map((u) => el('li', { className: 'frow' },
      el('span', { className: 'fname', textContent: u.name }),
      el('span', { className: 'fstatus' }),
      el('button', { className: 'ghost small', textContent: 'Unblock', onclick: () => run(() => social.unblock(u.id)) })));
    body.replaceChildren(el('h3', { textContent: 'Received' }), el('ul', { className: 'flist' }, ...(rows.length ? rows : [el('li', { className: 'empty', textContent: 'No requests.' })])),
      ...(sent.length ? [el('h3', { textContent: 'Sent' }), el('ul', { className: 'flist' }, ...sent)] : []),
      ...(blocked.length ? [el('h3', { textContent: 'Blocked' }), el('ul', { className: 'flist' }, ...blocked)] : []));
  }
  let searchSeq = 0;
  function drawAdd() {
    showList();
    const results = el('ul', { className: 'flist' });
    const box = el('input', { type: 'search', placeholder: 'Search players by name…', maxLength: 24, autocomplete: 'off', ariaLabel: 'Search players' });
    box.addEventListener('input', async () => {
      const q = box.value.trim();
      const mine = ++searchSeq;
      if (q.length < 2) return results.replaceChildren(el('li', { className: 'empty', textContent: 'Type at least two letters.' }));
      try {
        const users = await social.search(q);
        if (mine !== searchSeq) return;
        results.replaceChildren(...(users.length ? users.map((u) => el('li', { className: 'frow' },
          el('button', { className: 'fname linklike', onclick: () => showProfile(u.id) }, u.name),
          el('span', { className: 'fstatus', textContent: { friend: 'friend', sent: 'request sent', received: 'wants to be your friend', none: '' }[u.relation] ?? '' }),
          u.relation === 'none' || u.relation === 'received'
            ? el('button', { className: 'small', textContent: u.relation === 'received' ? 'Accept' : 'Add', onclick: async () => { await run(() => (u.relation === 'received' ? social.accept(u.id) : social.request(u.id))); box.dispatchEvent(new Event('input')); } })
            : null)) : [el('li', { className: 'empty', textContent: 'Nobody found.' })]));
      } catch (e) { toast(e.message); }
    });
    results.append(el('li', { className: 'empty', textContent: 'Type at least two letters.' }));
    body.replaceChildren(box, results);
    box.focus();
  }
  async function run(fn, ok) {
    try { await fn(); if (ok) toast(ok); } catch (e) { toast(e.message); }
  }

  // the input at the bottom: plain text goes to the open conversation, /Name text to that friend
  $('#friends-compose').addEventListener('submit', (e) => {
    e.preventDefault();
    const line = input.value.trim();
    if (!line) return;
    sendLine(line, thread, () => { input.value = ''; });
  });
  async function sendLine(line, to, done) {
    const cmd = social.parseCommand(line);
    if (cmd?.error) return toast(cmd.error);
    const target = cmd ? cmd.friend.id : to;
    if (!target) return toast('Pick a friend above, or type /FriendName message');
    try {
      await social.send(target, cmd ? cmd.text : line);
      done?.();
    } catch (err) { toast(err.message); }
  }

  // ------------------------------------------------ incoming messages ---
  social.onMessage = (m, friend, mine) => {
    if (thread && (m.from === thread || m.to === thread) && !history.some((h) => h.id === m.id)) {
      history.push(m);
      if (!mine && dlg.open && tab === 'chat') social.read(thread).catch(() => {});
    }
    if (mine) return;
    const watching = dlg.open && tab === 'chat' && (!thread || thread === m.from);
    if (watching) { if (thread === m.from && friend) friend.unread = 0; return; }
    ping('message');
    desktop(friend?.name ?? 'New message', m.body, () => { open('chat'); openThread(m.from); });
    peek.replaceChildren(el('b', { textContent: `${friend?.name ?? '?'}: ` }), m.body);
    peek.classList.add('show');
    peek.onclick = () => { peek.classList.remove('show'); open('chat'); openThread(m.from); };
    clearTimeout(peekTimer);
    peekTimer = setTimeout(() => peek.classList.remove('show'), 5000);
  };
  social.onNotice = (n) => {
    ping('message');
    const text = n.kind === 'request' ? `${n.from.name} wants to be your friend` : `You and ${n.from.name} are now friends`;
    toast(text);
    desktop('Boardiators', text, () => open(n.kind === 'request' ? 'requests' : 'friends'));
  };
  social.onInvite = (inv) => {
    ping('invite');
    toast(`${inv.from.name} invited you to a room`);
    desktop('Boardiators', `${inv.from.name} invited you to play`);
  };
  // after signing in: what piled up while you were away (requests are kept by the server, so offline players get them too)
  social.onGreet = ({ requests, unread, invites }) => {
    const bits = [requests && `${requests} friend request${requests > 1 ? 's' : ''}`, unread && `${unread} unread message${unread > 1 ? 's' : ''}`, invites && `${invites} invitation${invites > 1 ? 's' : ''}`].filter(Boolean);
    if (!bits.length) return;
    ping(invites ? 'invite' : 'message');
    toast(`You have ${bits.join(', ')}`);
  };
  social.onChange = () => { drawButton(); drawPopups(); draw(); drawInvite(); };

  // The invitations stay on screen (until answered, or until you go offline: the server drops them then).
  function drawPopups() {
    popups.replaceChildren(...social.invites.map((i) => el('div', { className: 'invite-pop', role: 'alert' },
      el('span', {}, el('b', { textContent: i.from.name }), ' invites you to play'),
      el('button', { className: 'small', textContent: 'Join', onclick: () => { social.dismiss(i.id); joinRoom(i.code); } }),
      el('button', { className: 'ghost small', textContent: '✕', ariaLabel: 'Dismiss', onclick: () => social.dismiss(i.id) }))));
  }

  // ------------------------------------------------------------ profile ---
  async function showProfile(id) {
    let p;
    try { p = await social.profile(id); } catch (e) { return toast(e.message); }
    const c = $('#profile-body');
    const worn = p.worn.length ? p.worn.map((i) => el('li', { textContent: itemName(i) })) : [el('li', { className: 'empty', textContent: 'Nothing equipped' })];
    const stat = (k, v) => el('div', { className: 'pstat' }, el('span', { textContent: k }), el('b', { textContent: v }));
    const actions = el('div', { className: 'row' });
    const act = (label, fn, cls = '') => actions.append(el('button', { className: `small ${cls}`, textContent: label, onclick: async () => { await run(fn); showProfile(id); } }));
    if (p.relation === 'blocked') act('Unblock', () => social.unblock(id));
    if (p.relation === 'none') act('Add friend', () => social.request(id));
    if (p.relation === 'received') act('Accept request', () => social.accept(id));
    if (p.relation === 'sent') act('Cancel request', () => social.decline(id), 'ghost');
    if (p.relation === 'friend') {
      actions.append(el('button', { className: 'small', textContent: '💬 Message', onclick: () => { profileDlg.close(); open('chat'); openThread(id); } }));
      const fr = social.friend(id);
      if (fr?.room && fr.room !== roomCode()) actions.append(el('button', { className: 'small', textContent: 'Join their room', onclick: () => joinFriend(fr) }));
      if (roomCode() && p.presence !== 'offline') actions.append(el('button', { className: 'small', textContent: 'Invite', onclick: () => run(() => social.invite(id, roomCode()), 'Invitation sent') }));
      act('Remove friend', () => social.remove(id), 'ghost');
    }
    if (p.relation !== 'self' && p.relation !== 'blocked') {
      actions.append(el('button', { className: 'small ghost danger', textContent: 'Block', onclick: async () => { if (!confirm(`Block ${p.name}? You stop being friends and they cannot contact you.`)) return; await run(() => social.block(id), `${p.name} blocked`); showProfile(id); } }));
    }
    c.replaceChildren(
      el('h2', { textContent: p.name }),
      el('p', { className: 'fstatus' }, dot(p.presence), ' ', p.relation === 'self' ? 'This is you' : statusLine(p.presence, p.lastSeen)),
      el('div', { className: 'pgrid' },
        stat('Level', String(p.level)), stat('Power', String(p.power)),
        stat('Win rate', winRate(p.wins, p.matches)), stat('Matches', `${p.wins} won / ${p.matches}`),
        stat('Missions cleared', String(p.missions)), stat('Signed up', dateOf(p.signedUp))),
      el('h3', { textContent: 'Equipment' }), el('ul', { className: 'pworn' }, ...worn),
      p.relation === 'self' ? '' : actions);
    if (!profileDlg.open) profileDlg.showModal();
  }
  $('#profile-close').addEventListener('click', () => profileDlg.close());
  profileDlg.addEventListener('click', (e) => { if (e.target === profileDlg) profileDlg.close(); });

  // ------------------------------------------------------------- invite ---
  const sentTo = new Set(); // friends invited in this dialog session
  function drawInvite() {
    if (!inviteDlg.open) return;
    const code = roomCode();
    const list = $('#invite-list');
    if (!user()) {
      list.replaceChildren(el('li', { className: 'empty', textContent: 'Sign in to invite friends directly. You can still copy the link.' }));
      return;
    }
    const on = social.online();
    list.replaceChildren(...(on.length ? on.map((f) => el('li', { className: 'frow' },
      dot(f.presence),
      el('button', { className: 'fname linklike', onclick: () => showProfile(f.id) }, f.name),
      el('span', { className: 'fstatus', textContent: statusLine(f.presence, f.lastSeen) }),
      el('button', {
        className: 'small', textContent: sentTo.has(f.id) ? 'Invited ✓' : 'Invite', disabled: sentTo.has(f.id) || !code,
        onclick: async () => { await run(() => social.invite(f.id, code), `Invited ${f.name}`); sentTo.add(f.id); drawInvite(); },
      }))) : [el('li', { className: 'empty', textContent: social.friends.length ? 'None of your friends is online right now.' : 'You have no friends yet. Open Friends to add some.' })]));
  }
  function openInvite() {
    sentTo.clear();
    $('#invite-code').textContent = roomCode() ?? '';
    inviteDlg.showModal();
    drawInvite();
  }
  $('#invite-close').addEventListener('click', () => inviteDlg.close());
  inviteDlg.addEventListener('click', (e) => { if (e.target === inviteDlg) inviteDlg.close(); });
  $('#invite-copy').addEventListener('click', async () => {
    const url = inviteLink();
    try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast(url); }
  });
  $('#invite-friends').addEventListener('click', () => { inviteDlg.close(); open('friends'); });

  drawButton();
  return { open, openInvite, showProfile, draw: social.onChange, openThread, sendLine };
}
