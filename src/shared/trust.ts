// Project trust (see src/main/trust.ts): shared between main and the page.

export type TrustDecision = 'trusted' | 'restricted';
/** What the page shows for a workspace: decided, undecided with a repository (ask), or no repository. */
export type TrustState = TrustDecision | 'ask' | 'none';

export interface TrustEntry {
  folder: string;
  decision: TrustDecision;
}

export const TRUST_TEXT = {
  question: 'Do you trust this project?',
  explain:
    'SplitNest runs Git in the background for the sidebar status, Source Control and agent tasks. A project’s own Git settings can make Git start programs. Trust only projects you made or got from people you trust.',
  restricted: 'Restricted: SplitNest doesn’t run Git in this project. Terminals, files and the editor work as usual.',
} as const;
