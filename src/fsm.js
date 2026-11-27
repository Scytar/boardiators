// Tiny finite state machine.
//
// States are declared up front with the events they accept, so an event that
// is invalid for the current state is rejected instead of silently corrupting
// the app (e.g. "START_GAME" while still on the menu).
//
//   const fsm = new StateMachine({
//     initial: 'menu',
//     states: {
//       menu:    { on: { CREATE: 'connecting' }, enter(ctx, payload) {}, exit(ctx) {} },
//       connecting: { on: { CONNECTED: 'lobby', FAILED: 'menu' } },
//     },
//   });
//   fsm.send('CREATE', { name: 'Ana' });

export class StateMachine {
  constructor({ initial, states, context = {}, onTransition = null }) {
    if (!states[initial]) throw new Error(`Unknown initial state "${initial}"`);
    this.states = states;
    this.context = context;
    this.state = initial;
    this.onTransition = onTransition;
    states[initial].enter?.(context, undefined);
  }

  can(event) {
    return Boolean(this.states[this.state].on?.[event]);
  }

  send(event, payload) {
    const from = this.state;
    const target = this.states[from].on?.[event];
    if (!target) {
      console.warn(`[fsm] "${event}" ignored in state "${from}"`);
      return false;
    }
    if (!this.states[target]) throw new Error(`Unknown target state "${target}"`);
    this.states[from].exit?.(this.context);
    this.state = target;
    this.onTransition?.(from, target, event);
    this.states[target].enter?.(this.context, payload);
    return true;
  }
}
