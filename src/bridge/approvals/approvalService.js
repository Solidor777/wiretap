import { windowApprovals } from '~/bridge/approvals/approvalQueue.js';
import { approvalGrants } from '~/bridge/approvals/grants.js';
import { sidecarApprovals } from '~/bridge/approvals/sidecarApproval.js';

export { setApprovalSocket } from '~/bridge/approvals/sidecarApproval.js';

/**
 * Asks about writes and holds the turn grants of this client. The asking route is chosen at each request from the
 * `endpointKind` client setting: an agent client asks the person in the MCP session through the sidecar, any other
 * client shows the approval window. Both routes share the one grant store.
 * @type {import('~/bridge/approvals/callApproval.js').ApprovalService}
 */
export const approvalService = {
   request(request) {
      if (game.settings.get('wiretap', 'endpointKind') === 'agent') {
         return sidecarApprovals.request(request);
      }
      return windowApprovals.request(request);
   },
   grants: approvalGrants,
};
