import type { SuspectState } from '../../core/events';

export interface NegotiationSuspect {
  readonly id: string;
  readonly alive: boolean;
  readonly state: SuspectState;
  readonly morale: { readonly value: number };
  adjustMorale(delta: number): void;
  forceSurrender(): boolean;
}

export interface NegotiationHostage {
  readonly id: string;
}
