/**
 * Per-command approval for actions that cross the workspace boundary or are
 * high-risk.
 *
 * The command guard still refuses these by default. The tool layer catches the
 * refusal, asks the user through the TUI, and — only when the user allows that
 * one command — re-plans it with the boundary lifted. Keeping the request and
 * the decision as data means the tool layer stays UI-free and testable.
 */

/**
 * Why the guard stopped the action.
 *
 * `workspace` covers both terminal commands that leave the working directory
 * and file tools pointed at a path outside it, so the user sees one vocabulary
 * regardless of which tool tried to cross the boundary.
 */
export type ApprovalKind = 'workspace' | 'high-risk' | 'network' | 'shell' | 'destructive';

/** What the user is asked to review. */
export interface ApprovalRequest {
  kind: ApprovalKind;
  /**
   * The exact command string the model wants to run, or — for the file tools —
   * the operation it wants to perform (`write_file /home/me/notes.txt`).
   */
  command: string;
  /** Directory the command would run in, or the target's parent directory. */
  cwd: string;
  /** Tool that triggered the request, when it is not `run_command`. */
  tool?: string;
  /** Absolute path the operation targets, for the file tools. */
  target?: string;
  /** True when `target` is outside the working directory. */
  outside?: boolean;
  /** The model's own explanation for why the escalation is necessary. */
  reason: string;
  /** The policy rule that was hit, phrased for a human. */
  detail: string;
  /** Extra guidance, usually how to avoid the escalation. */
  hint: string;
}

/** One-shot decision; there is deliberately no "remember forever" option. */
export type ApprovalDecision = 'allow' | 'deny';

/** UI hook: resolve when the user has reviewed the request. */
export type ApprovalHandler = (request: ApprovalRequest) => Promise<ApprovalDecision>;

/** Longest model explanation kept in a request, to keep the panel bounded. */
export const MAX_APPROVAL_REASON = 400;

/** Normalise the model-supplied `reason` argument for an approval request. */
export function approvalReason(value: unknown): string {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_APPROVAL_REASON);
}
