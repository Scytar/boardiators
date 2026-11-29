// Network servers for internet play (WebRTC).
//
// STUN lets two browsers discover their public addresses so they can connect
// directly. When routers/firewalls block a direct connection (common between
// different homes, mobile data, offices), traffic must go through a TURN
// relay instead — without one, joining just times out.
//
// Default relay: the free Open Relay Project by Metered
// (https://metered.ca/tools/openrelay/), 20 GB/month shared by everyone using
// its public secret. Fine for playing with friends. For something more
// reliable, create a free Metered account and paste your credentials URL in
// TURN_CREDENTIALS_URL — it's used instead.

export const STUN_URLS = ['stun:stun.l.google.com:19302', 'stun:stun.relay.metered.ca:80'];

export const OPEN_RELAY = Object.freeze({
  host: 'staticauth.openrelay.metered.ca',
  secret: 'openrelayprojectsecret', // public on purpose: it's the project's shared secret
});

/** e.g. 'https://yourapp.metered.live/api/v1/turn/credentials?apiKey=YOUR_KEY' — returns an iceServers array. */
export const TURN_CREDENTIALS_URL = '';
